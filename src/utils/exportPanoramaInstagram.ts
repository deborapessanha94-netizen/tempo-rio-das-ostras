import { createHiResExportCanvas, exportCanvasToPngDownload, loadImageSafe, roundRectPath } from './instagramCanvasShared';
import { buildSingleTrackAvcMp4, type Mp4EncodedSample } from './simpleMp4Muxer';

export interface PanoramaExportStationRank {
  code: string;
  nome: string;
  chuva_mm: number;
  vento_max_kmh?: number;
  rajada_max_kmh: number;
  dias_chuva: number;
  dia_mais_chuvoso_mm: number;
  dia_mais_chuvoso_iso: string | null;
  dia_mais_chuvoso_label: string | null;
}

export interface PanoramaExportData {
  start: string;
  end: string;
  labelPeriodo: string;
  totalDias: number;
  diasComChuva: number;
  mediaMunicipal: number;
  maiorEstacaoNome: string;
  maiorEstacaoChuva: number;
  rankingEstacoes: PanoramaExportStationRank[];
  avgWind?: number | null;
  maxWind?: number;
  maxWindInfo?: string;
  predominantWindDir?: string | null;
  maxGust: number;
  gustInfo: string;
  minTemp: number | null;
  avgTemp?: number | null;
  maxTemp: number | null;
  minHumidity?: number | null;
  avgHumidity?: number | null;
  maxHumidity?: number | null;
  minPressure?: number | null;
  avgPressure?: number | null;
  maxPressure?: number | null;
  sistemas: string[];
  isOutubroFull?: boolean;
}

export type PanoramaImageFormat = 'feed' | 'stories';

function sanitizePeriodSlug(data: PanoramaExportData): string {
  const s = (data.start || 'inicio').replace(/[^0-9a-zA-Z-]/g, '');
  const e = (data.end || 'fim').replace(/[^0-9a-zA-Z-]/g, '');
  return `${s}_a_${e}`;
}

export function triggerBlobDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  return filename;
}

export async function downloadRemoteAsset(url: string, filename: string): Promise<void> {
  try {
    const res = await fetch(url, { mode: 'cors', cache: 'no-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    triggerBlobDownload(blob, filename);
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.target = '_blank';
    a.rel = 'noreferrer';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }
}

export function exportPanoramaCaptionTxt(caption: string, data: PanoramaExportData): string {
  const filename = `legenda_panorama_${sanitizePeriodSlug(data)}.txt`;
  const blob = new Blob(['\ufeff' + caption], { type: 'text/plain;charset=utf-8' });
  return triggerBlobDownload(blob, filename);
}

function drawWrappedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines = 4
): number {
  const words = String(text || '').split(/\s+/);
  let line = '';
  let curY = y;
  let count = 0;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(testLine).width > maxWidth && line) {
      count++;
      if (count >= maxLines) {
        let clipped = line;
        while (ctx.measureText(`${clipped}...`).width > maxWidth && clipped.length > 4) {
          clipped = clipped.slice(0, -1);
        }
        ctx.fillText(`${clipped}...`, x, curY);
        return curY + lineHeight;
      }
      ctx.fillText(line, x, curY);
      line = words[i];
      curY += lineHeight;
    } else {
      line = testLine;
    }
  }
  if (line) {
    ctx.fillText(line, x, curY);
    curY += lineHeight;
  }
  return curY;
}

const REELS_FPS = 30;
const REELS_CROSSFADE_MS = 450;
const REELS_BITRATE_BPS = 20_000_000;
export const REELS_SLIDE_DURATIONS_MS = [6000, 6500, 9000, 6500, 7000, 5000] as const;

function renderReelsTopProgressBar(
  ctx: CanvasRenderingContext2D,
  W: number,
  slideIdx: number,
  slideProgress: number
) {
  const padX = 72;
  const contentW = W - padX * 2;
  const segGap = 12;
  const segW = (contentW - segGap * 5) / 6;
  const barY = 44;
  for (let s = 0; s < 6; s++) {
    const sx = padX + s * (segW + segGap);
    roundRectPath(ctx, sx, barY, segW, 8, 4);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
    ctx.fill();
    const fillFrac = s < slideIdx ? 1 : s === slideIdx ? Math.min(1, Math.max(0.02, slideProgress)) : 0;
    if (fillFrac > 0) {
      roundRectPath(ctx, sx, barY, Math.max(4, segW * fillFrac), 8, 4);
      ctx.fillStyle = '#FF8244';
      ctx.fill();
    }
  }
}

function renderPanoramaSlideFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  data: PanoramaExportData,
  slideIdx: number,
  logoImg: HTMLImageElement | null,
  options?: {
    isVideo?: boolean;
    slideProgress01?: number;
    showTopBar?: boolean;
  }
) {
  const isStory = H > 1500;
  const padX = 72;
  const contentW = W - padX * 2;
  const slideProgress = options?.slideProgress01 ?? 1;

  // 1. Background gradient
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070D19');
  bg.addColorStop(0.55, '#0B1324');
  bg.addColorStop(1, '#111E3A');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // Subtle amber & blue atmospheric glows
  const glow1 = ctx.createRadialGradient(W * 0.85, H * 0.14, 20, W * 0.85, H * 0.14, W * 0.65);
  glow1.addColorStop(0, 'rgba(255, 130, 68, 0.18)');
  glow1.addColorStop(1, 'rgba(255, 130, 68, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.15, H * 0.82, 20, W * 0.15, H * 0.82, W * 0.55);
  glow2.addColorStop(0, 'rgba(56, 189, 248, 0.12)');
  glow2.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  // Reels segmented progress bar at very top during video mode
  let cursorY = isStory ? 84 : 62;
  if (options?.isVideo) {
    if (options.showTopBar !== false) {
      renderReelsTopProgressBar(ctx, W, slideIdx, slideProgress);
    }
    cursorY = 92;
  }

  // 2. Header Bar (Badge + Logo / Brand + Handle)
  const logoH = isStory ? 96 : 82;
  if (logoImg) {
    const ratio = logoImg.width / Math.max(1, logoImg.height);
    ctx.drawImage(logoImg, padX, cursorY, logoH * ratio, logoH);
  } else {
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 34px Inter, sans-serif';
    ctx.fillText('TEMPO EM RIO DAS OSTRAS', padX, cursorY + 54);
  }

  // Right Pill: RETROSPECTIVA OFICIAL + @tempoemriodasostras
  const badgeText = 'RETROSPECTIVA OFICIAL';
  ctx.font = 'bold 20px "JetBrains Mono", monospace';
  const badgeW = ctx.measureText(badgeText).width + 40;
  const badgeH = 42;
  const badgeX = W - padX - badgeW;
  const badgeY = cursorY + 4;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 21);
  ctx.fillStyle = 'rgba(255, 130, 68, 0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 130, 68, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#FF8244';
  ctx.textAlign = 'center';
  ctx.fillText(badgeText, badgeX + badgeW / 2, badgeY + 28);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 22px "JetBrains Mono", monospace';
  ctx.fillText('@tempoemriodasostras', W - padX, badgeY + badgeH + 30);
  ctx.textAlign = 'left';

  cursorY += logoH + (isStory ? 34 : 24);

  // Subtle horizontal divider
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, cursorY);
  ctx.lineTo(W - padX, cursorY);
  ctx.stroke();

  cursorY += isStory ? 54 : 38;
  const footerReserve = isStory ? 130 : 108;
  const bodyBottom = H - footerReserve;

  // Helper for glass cards
  const drawCard = (x: number, y: number, w: number, h: number, highlight = false) => {
    roundRectPath(ctx, x, y, w, h, 26);
    ctx.fillStyle = highlight ? 'rgba(255, 255, 255, 0.09)' : 'rgba(255, 255, 255, 0.05)';
    ctx.fill();
    ctx.strokeStyle = highlight ? 'rgba(255, 130, 68, 0.42)' : 'rgba(255, 255, 255, 0.13)';
    ctx.lineWidth = 2;
    ctx.stroke();
  };

  // Fade-in subtle opacity during video slide entrance
  if (options?.isVideo && slideProgress < 0.14) {
    ctx.save();
    ctx.globalAlpha = Math.max(0.2, slideProgress / 0.14);
  } else {
    ctx.save();
  }

  // 3. Render Slide Content
  if (slideIdx === 0) {
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.fillText('PANORAMA DO CLIMA', padX, cursorY);
    cursorY += 56;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 58 : 50}px Inter, sans-serif`;
    cursorY = drawWrappedText(ctx, data.labelPeriodo, padX, cursorY, contentW, isStory ? 68 : 58, 2);

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 28px Inter, sans-serif';
    ctx.fillText('Resumo consolidado da rede pluviométrica municipal', padX, cursorY + 12);
    cursorY += isStory ? 84 : 60;

    // Hero Max Station Card
    const heroH = isStory ? 340 : 285;
    drawCard(padX, cursorY, contentW, heroH, true);
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 22px "JetBrains Mono", monospace';
    ctx.fillText('REGIÃO MAIS CHUVOSA · VOLUME MÁXIMO', padX + 42, cursorY + 58);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 112 : 96}px "JetBrains Mono", monospace`;
    ctx.fillText(`${data.maiorEstacaoChuva.toFixed(1)} mm`, padX + 42, cursorY + (isStory ? 186 : 168));

    ctx.fillStyle = '#E2E8F0';
    ctx.font = '700 32px Inter, sans-serif';
    drawWrappedText(ctx, data.maiorEstacaoNome, padX + 42, cursorY + (isStory ? 255 : 226), contentW - 84, 38, 2);
    cursorY += heroH + 34;

    // 2 Side-by-Side KPI cards
    const colGap = 28;
    const colW = (contentW - colGap) / 2;
    const kpiH = isStory ? 250 : 215;

    drawCard(padX, cursorY, colW, kpiH);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText('Média Municipal', padX + 36, cursorY + 58);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `800 ${isStory ? 66 : 58}px "JetBrains Mono", monospace`;
    ctx.fillText(`${data.mediaMunicipal.toFixed(1)} mm`, padX + 36, cursorY + 145);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 21px Inter, sans-serif';
    ctx.fillText('Média da rede ativa', padX + 36, cursorY + (isStory ? 202 : 182));

    drawCard(padX + colW + colGap, cursorY, colW, kpiH);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 24px Inter, sans-serif';
    ctx.fillText('Dias com Chuva', padX + colW + colGap + 36, cursorY + 58);
    ctx.fillStyle = '#34D399';
    ctx.font = `800 ${isStory ? 66 : 58}px "JetBrains Mono", monospace`;
    ctx.fillText(`${data.diasComChuva} / ${data.totalDias}`, padX + colW + colGap + 36, cursorY + 145);
    ctx.fillStyle = '#64748B';
    ctx.font = '500 21px Inter, sans-serif';
    const pctRainy = data.totalDias > 0 ? Math.round((data.diasComChuva / data.totalDias) * 100) : 0;
    ctx.fillText(`${pctRainy}% do período`, padX + colW + colGap + 36, cursorY + (isStory ? 202 : 182));
    cursorY += kpiH + 34;

    if (data.maxGust > 0 && cursorY + 180 <= bodyBottom) {
      const gustH = isStory ? 190 : 148;
      drawCard(padX, cursorY, contentW, gustH);
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 22px "JetBrains Mono", monospace';
      ctx.fillText('RAJADA MÁXIMA NO PERÍODO', padX + 38, cursorY + 54);
      ctx.fillStyle = '#FF8244';
      ctx.font = `800 ${isStory ? 44 : 38}px "JetBrains Mono", monospace`;
      ctx.fillText(`${data.maxGust.toFixed(1)} km/h`, padX + 38, cursorY + 108);
      ctx.fillStyle = '#CBD5E1';
      ctx.font = '500 22px Inter, sans-serif';
      drawWrappedText(ctx, data.gustInfo || '', padX + 38, cursorY + (isStory ? 148 : 138), contentW - 76, 28, 1);
    }
  } else if (slideIdx === 1) {
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.fillText('VOLUME DE CHUVA NO PERÍODO', padX, cursorY);
    cursorY += 62;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 64 : 56}px "JetBrains Mono", monospace`;
    ctx.fillText(`${data.mediaMunicipal.toFixed(1)} mm Acumulados`, padX, cursorY);
    cursorY += 42;

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 28px Inter, sans-serif';
    ctx.fillText(`${data.labelPeriodo} · Média ponderada entre estações`, padX, cursorY + 14);
    cursorY += isStory ? 96 : 70;

    const avgRate = data.totalDias > 0 ? (data.mediaMunicipal / data.totalDias).toFixed(1) : '0.0';
    const pctDias = data.totalDias > 0 ? Math.round((data.diasComChuva / data.totalDias) * 100) : 0;
    const rows = [
      {
        label: 'FREQUÊNCIA DE CHUVA',
        value: `${data.diasComChuva} de ${data.totalDias} dias (${pctDias}% do período)`,
        color: '#34D399',
      },
      {
        label: 'PICO DE VOLUME NA REDE',
        value: `${data.maiorEstacaoChuva.toFixed(1)} mm em ${data.maiorEstacaoNome}`,
        color: '#FF8244',
      },
      {
        label: 'TAXA MÉDIA DIÁRIA MUNICIPAL',
        value: `${avgRate} mm/dia ao longo de ${data.totalDias} ${data.totalDias === 1 ? 'dia' : 'dias'}`,
        color: '#FFFFFF',
      },
    ];

    const cardH = isStory ? 225 : 185;
    rows.forEach((row) => {
      drawCard(padX, cursorY, contentW, cardH, row.color === '#FF8244');
      ctx.fillStyle = '#94A3B8';
      ctx.font = 'bold 22px "JetBrains Mono", monospace';
      ctx.fillText(row.label, padX + 40, cursorY + 56);
      ctx.fillStyle = row.color;
      ctx.font = `800 ${isStory ? 38 : 34}px Inter, sans-serif`;
      drawWrappedText(ctx, row.value, padX + 40, cursorY + 114, contentW - 80, 44, 2);
      cursorY += cardH + (isStory ? 32 : 24);
    });
  } else if (slideIdx === 2) {
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 25px "JetBrains Mono", monospace';
    ctx.fillText('RANKING POR ESTAÇÃO', padX, cursorY);
    cursorY += 54;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 41 : 36}px Inter, sans-serif`;
    ctx.fillText('Acumulado, Pico Diário & Dias de Chuva', padX, cursorY);
    cursorY += 44;

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 24px "JetBrains Mono", monospace';
    ctx.fillText(`${data.labelPeriodo} · ${data.rankingEstacoes.length} estações`, padX, cursorY);
    cursorY += isStory ? 44 : 28;

    const stations = data.rankingEstacoes.slice(0, 6);
    const maxRain = Math.max(0.1, data.maiorEstacaoChuva || 1);
    const availH = bodyBottom - cursorY;
    const gap = isStory ? 22 : 14;
    const rowH = Math.min(isStory ? 210 : 146, Math.floor((availH - gap * Math.max(0, stations.length - 1)) / Math.max(1, stations.length)));

    stations.forEach((st, idx) => {
      drawCard(padX, cursorY, contentW, rowH, idx === 0);

      // Rank + station name
      ctx.fillStyle = '#FF8244';
      ctx.font = `900 ${isStory ? 30 : 26}px "JetBrains Mono", monospace`;
      const rankLabel = `${idx + 1}º`;
      ctx.fillText(rankLabel, padX + 30, cursorY + (isStory ? 52 : 42));
      const rankW = ctx.measureText(rankLabel).width + 14;

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `700 ${isStory ? 29 : 25}px Inter, sans-serif`;
      let stName = st.nome;
      const maxNameW = contentW - 310;
      while (ctx.measureText(stName).width > maxNameW && stName.length > 8) {
        stName = `${stName.slice(0, -2)}…`;
      }
      ctx.fillText(stName, padX + 30 + rankW, cursorY + (isStory ? 52 : 42));

      // Total mm on right
      ctx.textAlign = 'right';
      ctx.fillStyle = '#FF8244';
      ctx.font = `900 ${isStory ? 34 : 29}px "JetBrains Mono", monospace`;
      ctx.fillText(`${st.chuva_mm.toFixed(1)} mm`, W - padX - 30, cursorY + (isStory ? 52 : 42));
      ctx.textAlign = 'left';

      // Progress bar
      const barY = cursorY + (isStory ? 78 : 60);
      const barW = contentW - 60;
      const barH = 12;
      roundRectPath(ctx, padX + 30, barY, barW, barH, 6);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.10)';
      ctx.fill();

      const pct = Math.min(1, Math.max(0.02, st.chuva_mm / maxRain));
      roundRectPath(ctx, padX + 30, barY, Math.max(12, barW * pct), barH, 6);
      ctx.fillStyle = '#FF8244';
      ctx.fill();

      // Metadata line: Dia mais chuvoso + Dias com chuva + Rajada
      const metaY = cursorY + (isStory ? 132 : 104);
      const wettestTxt =
        st.dia_mais_chuvoso_mm > 0 && st.dia_mais_chuvoso_label
          ? `+Chuvoso: ${st.dia_mais_chuvoso_label} (${st.dia_mais_chuvoso_mm.toFixed(1)} mm)`
          : '+Chuvoso: Sem chuva';
      ctx.fillStyle = '#E2E8F0';
      ctx.font = `600 ${isStory ? 24 : 21}px "JetBrains Mono", monospace`;
      ctx.fillText(wettestTxt, padX + 30, metaY);

      ctx.textAlign = 'right';
      ctx.fillStyle = '#34D399';
      const diasTxt = `${st.dias_chuva}/${data.totalDias} dias c/ chuva`;
      ctx.fillText(diasTxt, W - padX - 30, metaY);
      ctx.textAlign = 'left';

      if (isStory && ((st.vento_max_kmh ?? 0) > 0 || st.rajada_max_kmh > 0) && rowH >= 170) {
        ctx.fillStyle = '#94A3B8';
        ctx.font = '500 22px "JetBrains Mono", monospace';
        const windParts: string[] = [];
        if ((st.vento_max_kmh ?? 0) > 0) windParts.push(`Vento máx: ${(st.vento_max_kmh ?? 0).toFixed(1)} km/h`);
        if (st.rajada_max_kmh > 0) windParts.push(`Rajada: ${st.rajada_max_kmh.toFixed(1)} km/h`);
        ctx.fillText(windParts.join(' · '), padX + 30, metaY + 38);
      }

      cursorY += rowH + gap;
    });
  } else if (slideIdx === 3) {
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.fillText('VENTO, TEMPERATURA, UMIDADE E PRESSÃO', padX, cursorY);
    cursorY += 54;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 56 : 48}px Inter, sans-serif`;
    ctx.fillText('Comportamento da Atmosfera', padX, cursorY);
    cursorY += 42;

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 26px Inter, sans-serif';
    ctx.fillText(data.labelPeriodo, padX, cursorY);
    cursorY += isStory ? 58 : 38;

    // Card 1: Vento Sustentado + Rajada Máxima
    const card1H = isStory ? 340 : 262;
    drawCard(padX, cursorY, contentW, card1H, true);
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 23px "JetBrains Mono", monospace';
    ctx.fillText('VENTO SUSTENTADO E RAJADAS', padX + 40, cursorY + 54);

    const colHalfW = (contentW - 104) / 2;
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('Sustentado Máximo', padX + 40, cursorY + (isStory ? 104 : 94));
    ctx.fillStyle = '#38BDF8';
    ctx.font = `900 ${isStory ? 66 : 56}px "JetBrains Mono", monospace`;
    ctx.fillText(
      (data.maxWind ?? 0) > 0 ? `${(data.maxWind ?? 0).toFixed(1)} km/h` : '--',
      padX + 40,
      cursorY + (isStory ? 180 : 156)
    );

    const rightX = padX + 40 + colHalfW + 24;
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 22px Inter, sans-serif';
    ctx.fillText('Rajada Máxima', rightX, cursorY + (isStory ? 104 : 94));
    ctx.fillStyle = '#FF8244';
    ctx.font = `900 ${isStory ? 66 : 56}px "JetBrains Mono", monospace`;
    ctx.fillText(
      data.maxGust > 0 ? `${data.maxGust.toFixed(1)} km/h` : '--',
      rightX,
      cursorY + (isStory ? 180 : 156)
    );

    const windFootParts: string[] = [];
    if (data.avgWind !== undefined && data.avgWind !== null) {
      windFootParts.push(`Média sustentada: ${data.avgWind.toFixed(1)} km/h`);
    }
    if (data.predominantWindDir) {
      windFootParts.push(`Dir. predom.: ${data.predominantWindDir}`);
    }
    if (data.gustInfo) {
      windFootParts.push(`Pico rajada: ${data.gustInfo}`);
    }
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 24px Inter, sans-serif';
    drawWrappedText(
      ctx,
      windFootParts.join(' · ') || 'Ventos regulares observados na rede.',
      padX + 40,
      cursorY + (isStory ? 236 : 198),
      contentW - 80,
      32,
      3
    );
    cursorY += card1H + (isStory ? 34 : 24);

    // Card 2: Temperatura
    const tempCardH = isStory ? 215 : 162;
    drawCard(padX, cursorY, contentW, tempCardH);
    ctx.fillStyle = '#94A3B8';
    ctx.font = 'bold 22px "JetBrains Mono", monospace';
    ctx.fillText('TEMPERATURA NA REDE (MÍN · MÁX)', padX + 40, cursorY + 48);

    const tempStr =
      data.minTemp !== null && data.maxTemp !== null
        ? `${data.minTemp.toFixed(1)}°C a ${data.maxTemp.toFixed(1)}°C`
        : '--';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 64 : 52}px "JetBrains Mono", monospace`;
    ctx.fillText(tempStr, padX + 40, cursorY + (isStory ? 132 : 108));

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 24px Inter, sans-serif';
    ctx.fillText(
      data.avgTemp !== undefined && data.avgTemp !== null
        ? `Temperatura média do período: ${data.avgTemp.toFixed(1)}°C`
        : 'Amplitude térmica consolidada nas estações de Rio das Ostras.',
      padX + 40,
      cursorY + (isStory ? 182 : 144)
    );
    cursorY += tempCardH + (isStory ? 30 : 20);

    // Cards 3 e 4 lado a lado: Umidade (%) e Pressão (hPa)
    const duoGap = 24;
    const duoW = (contentW - duoGap) / 2;
    const duoH = isStory ? 245 : 185;

    drawCard(padX, cursorY, duoW, duoH);
    ctx.fillStyle = '#38BDF8';
    ctx.font = 'bold 21px "JetBrains Mono", monospace';
    ctx.fillText('UMIDADE RELATIVA', padX + 34, cursorY + 48);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 54 : 44}px "JetBrains Mono", monospace`;
    const humRange =
      data.minHumidity !== undefined && data.minHumidity !== null && data.maxHumidity !== undefined && data.maxHumidity !== null
        ? `${Math.round(data.minHumidity)}%–${Math.round(data.maxHumidity)}%`
        : '--';
    ctx.fillText(humRange, padX + 34, cursorY + (isStory ? 132 : 106));
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 23px Inter, sans-serif';
    ctx.fillText(
      data.avgHumidity !== undefined && data.avgHumidity !== null
        ? `Média: ${Math.round(data.avgHumidity)}%`
        : 'Sem registro',
      padX + 34,
      cursorY + (isStory ? 190 : 150)
    );

    const pressX = padX + duoW + duoGap;
    drawCard(pressX, cursorY, duoW, duoH);
    ctx.fillStyle = '#A5B4FC';
    ctx.font = 'bold 21px "JetBrains Mono", monospace';
    ctx.fillText('PRESSÃO ATMOSFÉRICA', pressX + 34, cursorY + 48);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 50 : 40}px "JetBrains Mono", monospace`;
    ctx.fillText(
      data.avgPressure !== undefined && data.avgPressure !== null
        ? `${data.avgPressure.toFixed(1)} hPa`
        : '--',
      pressX + 34,
      cursorY + (isStory ? 132 : 106)
    );
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 22px Inter, sans-serif';
    ctx.fillText(
      data.minPressure !== undefined && data.minPressure !== null && data.maxPressure !== undefined && data.maxPressure !== null
        ? `Faixa: ${data.minPressure.toFixed(1)}–${data.maxPressure.toFixed(1)}`
        : 'Sem registro',
      pressX + 34,
      cursorY + (isStory ? 190 : 150)
    );
  } else if (slideIdx === 4) {
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.fillText('SISTEMAS METEOROLÓGICOS', padX, cursorY);
    cursorY += 58;

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 58 : 50}px Inter, sans-serif`;
    ctx.fillText('O Que Comandou o Tempo', padX, cursorY);
    cursorY += 44;

    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 26px Inter, sans-serif';
    ctx.fillText(data.labelPeriodo, padX, cursorY);
    cursorY += isStory ? 68 : 48;

    const systems =
      data.sistemas.length > 0
        ? data.sistemas.slice(0, 6)
        : ['Circulação marítima pós-frontal e instabilidades locais costeiras.'];
    const sysH = isStory ? 148 : 112;
    const sysGap = isStory ? 24 : 18;

    systems.forEach((sis) => {
      if (cursorY + sysH > bodyBottom) return;
      drawCard(padX, cursorY, contentW, sysH, true);
      ctx.fillStyle = '#FF8244';
      ctx.beginPath();
      ctx.arc(padX + 44, cursorY + sysH / 2, 10, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = `600 ${isStory ? 30 : 26}px Inter, sans-serif`;
      drawWrappedText(ctx, sis, padX + 76, cursorY + sysH / 2 - (isStory ? 10 : 8), contentW - 110, 34, 2);
      cursorY += sysH + sysGap;
    });
  } else {
    // Slide 5: Encerramento
    const midY = cursorY + (bodyBottom - cursorY) * 0.44;
    ctx.textAlign = 'center';

    ctx.fillStyle = 'rgba(255, 130, 68, 0.16)';
    ctx.beginPath();
    ctx.arc(W / 2, midY - 230, 74, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 130, 68, 0.55)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 46px "JetBrains Mono", monospace';
    ctx.fillText('RO', W / 2, midY - 214);

    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 26px "JetBrains Mono", monospace';
    ctx.fillText('ENCERRAMENTO OFICIAL', W / 2, midY - 102);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = `900 ${isStory ? 60 : 52}px Inter, sans-serif`;
    ctx.fillText('TEMPO em Rio das Ostras', W / 2, midY - 24);

    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 28px Inter, sans-serif';
    drawWrappedText(
      ctx,
      'Portal integrado de monitoramento meteorológico, alerta hidrológico e orla marítima.',
      W / 2,
      midY + 46,
      contentW - 100,
      38,
      3
    );

    const ctaW = contentW - 140;
    const ctaH = 160;
    const ctaX = (W - ctaW) / 2;
    const ctaY = midY + 180;
    drawCard(ctaX, ctaY, ctaW, ctaH, true);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 28px Inter, sans-serif';
    ctx.fillText('Acompanhe em tempo real:', W / 2, ctaY + 62);
    ctx.fillStyle = '#FF8244';
    ctx.font = 'bold 38px "JetBrains Mono", monospace';
    ctx.fillText('@tempoemriodasostras', W / 2, ctaY + 118);

    ctx.textAlign = 'left';
  }

  ctx.restore();

  // 4. Footer bar
  const footerY = H - (isStory ? 84 : 64);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(padX, footerY - 34);
  ctx.lineTo(W - padX, footerY - 34);
  ctx.stroke();

  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 22px "JetBrains Mono", monospace';
  ctx.fillText(`Lâmina ${slideIdx + 1} de 6`, padX, footerY);

  ctx.textAlign = 'right';
  ctx.fillText('Rede Pluviométrica de Rio das Ostras', W - padX, footerY);
  ctx.textAlign = 'left';
}

export async function exportPanoramaSlidePng(
  data: PanoramaExportData,
  slideIdx: number,
  format: PanoramaImageFormat,
  siteBase: string
): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const logoImg = await loadImageSafe(`${siteBase}/img/logo-transparent.png`);

  const W = 1080;
  const H = format === 'stories' ? 1920 : 1350;
  const { canvas, ctx } = createHiResExportCanvas(W, H, 3);

  ctx.save();
  renderPanoramaSlideFrame(ctx, W, H, data, slideIdx, logoImg, { isVideo: false });
  ctx.restore();

  const slug = sanitizePeriodSlug(data);
  const filename = `panorama_${slug}_${format}_lamina_${slideIdx + 1}.png`;
  return exportCanvasToPngDownload(canvas, filename);
}

export async function exportAllPanoramaSlidesPng(
  data: PanoramaExportData,
  format: PanoramaImageFormat,
  siteBase: string,
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const logoImg = await loadImageSafe(`${siteBase}/img/logo-transparent.png`);
  const W = 1080;
  const H = format === 'stories' ? 1920 : 1350;
  const { canvas, ctx } = createHiResExportCanvas(W, H, 3);
  const slug = sanitizePeriodSlug(data);

  for (let i = 0; i < 6; i++) {
    onProgress?.(i + 1, 6);
    ctx.save();
    ctx.clearRect(0, 0, W, H);
    renderPanoramaSlideFrame(ctx, W, H, data, i, logoImg, { isVideo: false });
    ctx.restore();
    await exportCanvasToPngDownload(canvas, `panorama_${slug}_${format}_lamina_${i + 1}.png`);
    if (i < 5) {
      await new Promise((r) => window.setTimeout(r, 380));
    }
  }
}

interface ReelsTimelineSample {
  activeSlideIdx: number;
  barSlideIdx: number;
  slideProgress01: number;
  contentAlpha: number;
  offsetY: number;
}

function getReelsTotalDurationMs(): number {
  return REELS_SLIDE_DURATIONS_MS.reduce((acc, ms) => acc + ms, 0);
}

function getReelsSlideStartFrames(fps: number): Set<number> {
  const frames = new Set<number>([0]);
  let accMs = 0;
  for (let i = 0; i < REELS_SLIDE_DURATIONS_MS.length - 1; i++) {
    accMs += REELS_SLIDE_DURATIONS_MS[i];
    frames.add(Math.round((accMs / 1000) * fps));
  }
  return frames;
}

function getReelsTimelineSample(elapsedMs: number): ReelsTimelineSample {
  const totalMs = getReelsTotalDurationMs();
  const clamped = Math.min(Math.max(0, elapsedMs), totalMs);
  const halfFadeMs = REELS_CROSSFADE_MS / 2;
  let cursor = 0;
  for (let idx = 0; idx < REELS_SLIDE_DURATIONS_MS.length; idx++) {
    const dur = REELS_SLIDE_DURATIONS_MS[idx];
    const end = cursor + dur;
    if (clamped < end || idx === REELS_SLIDE_DURATIONS_MS.length - 1) {
      const localMs = Math.min(dur, Math.max(0, clamped - cursor));
      const slideProgress01 = Math.min(1, Math.max(0.01, localMs / dur));
      const remaining = end - clamped;

      if (idx < REELS_SLIDE_DURATIONS_MS.length - 1 && remaining > 0 && remaining <= halfFadeMs) {
        // Outgoing half: smooth fade to deep navy backdrop without overlapping next slide text
        const tOut = 1 - remaining / halfFadeMs;
        const easeOut = 0.5 - 0.5 * Math.cos(Math.PI * tOut);
        return {
          activeSlideIdx: idx,
          barSlideIdx: idx,
          slideProgress01,
          contentAlpha: 1 - easeOut,
          offsetY: Math.round(-10 * easeOut),
        };
      }

      if (idx > 0 && localMs < halfFadeMs) {
        // Incoming half: crisp reveal from backdrop with subtle upward glide
        const tIn = localMs / halfFadeMs;
        const easeIn = 0.5 - 0.5 * Math.cos(Math.PI * tIn);
        return {
          activeSlideIdx: idx,
          barSlideIdx: idx,
          slideProgress01,
          contentAlpha: easeIn,
          offsetY: Math.round(14 * (1 - easeIn)),
        };
      }

      return {
        activeSlideIdx: idx,
        barSlideIdx: idx,
        slideProgress01,
        contentAlpha: 1,
        offsetY: 0,
      };
    }
    cursor = end;
  }
  return {
    activeSlideIdx: 5,
    barSlideIdx: 5,
    slideProgress01: 1,
    contentAlpha: 1,
    offsetY: 0,
  };
}

function preRenderReelsSlideCanvases(
  W: number,
  H: number,
  data: PanoramaExportData,
  logoImg: HTMLImageElement | null
): HTMLCanvasElement[] {
  const slides: HTMLCanvasElement[] = [];
  for (let i = 0; i < 6; i++) {
    const offscreen = document.createElement('canvas');
    offscreen.width = W;
    offscreen.height = H;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) {
      throw new Error('Contexto 2D indisponível ao preparar lâminas.');
    }
    offCtx.imageSmoothingEnabled = true;
    offCtx.imageSmoothingQuality = 'high';
    renderPanoramaSlideFrame(offCtx, W, H, data, i, logoImg, {
      isVideo: true,
      slideProgress01: 1,
      showTopBar: false,
    });
    slides.push(offscreen);
  }
  return slides;
}

function compositeReelsFrame(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  slideCanvases: HTMLCanvasElement[],
  elapsedMs: number
) {
  const sample = getReelsTimelineSample(elapsedMs);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, '#070D19');
  bg.addColorStop(0.55, '#0B1324');
  bg.addColorStop(1, '#111E3A');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  if (sample.contentAlpha > 0.01) {
    ctx.globalAlpha = sample.contentAlpha;
    ctx.drawImage(slideCanvases[sample.activeSlideIdx], 0, sample.offsetY, W, H);
  }

  ctx.globalAlpha = 1;
  renderReelsTopProgressBar(ctx, W, sample.barSlideIdx, sample.slideProgress01);
  ctx.restore();
}

function toUint8Array(source: AllowSharedBufferSource): Uint8Array {
  if (ArrayBuffer.isView(source)) {
    return new Uint8Array(
      source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength)
    );
  }
  return new Uint8Array(source.slice(0));
}

async function encodeReelsWithWebCodecs(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  slideCanvases: HTMLCanvasElement[],
  onProgress?: (pct: number) => void
): Promise<Blob> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoFrame === 'undefined') {
    throw new Error('WebCodecs VideoEncoder indisponível.');
  }

  const candidateConfigs: Array<{
    codec: string;
    hardwareAcceleration: HardwareAcceleration;
  }> = [
    { codec: 'avc1.64002a', hardwareAcceleration: 'no-preference' },
    { codec: 'avc1.640028', hardwareAcceleration: 'no-preference' },
    { codec: 'avc1.4d002a', hardwareAcceleration: 'no-preference' },
    { codec: 'avc1.64002a', hardwareAcceleration: 'prefer-software' },
    { codec: 'avc1.4d002a', hardwareAcceleration: 'prefer-software' },
    { codec: 'avc1.42E02a', hardwareAcceleration: 'no-preference' },
  ];

  let selectedConfig: VideoEncoderConfig | null = null;
  for (const cand of candidateConfigs) {
    const cfg: VideoEncoderConfig = {
      codec: cand.codec,
      width: W,
      height: H,
      bitrate: REELS_BITRATE_BPS,
      bitrateMode: 'variable',
      framerate: REELS_FPS,
      latencyMode: 'realtime',
      hardwareAcceleration: cand.hardwareAcceleration,
      avc: { format: 'avc' },
    };
    try {
      const support = await VideoEncoder.isConfigSupported(cfg);
      if (support.supported && support.config) {
        selectedConfig = {
          ...support.config,
          latencyMode: 'realtime',
          avc: { format: 'avc' },
        };
        break;
      }
    } catch {}
  }

  if (!selectedConfig) {
    throw new Error('Nenhum perfil H.264 High/Main compatível no VideoEncoder.');
  }

  const samples: Mp4EncodedSample[] = [];
  let avcDecoderConfigRecord: Uint8Array | null = null;
  let encoderError: Error | null = null;
  let prevChunkTs = -1;

  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (meta?.decoderConfig?.description && !avcDecoderConfigRecord) {
        avcDecoderConfigRecord = toUint8Array(meta.decoderConfig.description);
      }
      if (chunk.timestamp < prevChunkTs) {
        encoderError = new Error('Ordenação temporal fora de sequência no encoder.');
        return;
      }
      prevChunkTs = chunk.timestamp;

      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      samples.push({
        data: bytes,
        isKeyFrame: chunk.type === 'key',
        durationTicks: 3000, // 90000 timescale / 30 fps
      });
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    encoder.configure(selectedConfig);

    const totalDurationMs = getReelsTotalDurationMs();
    const totalFrames = Math.round((totalDurationMs / 1000) * REELS_FPS);
    const keyFrames = getReelsSlideStartFrames(REELS_FPS);

    for (let frameIdx = 0; frameIdx < totalFrames; frameIdx++) {
      if (encoderError) throw encoderError;

      while (encoder.encodeQueueSize > 8) {
        await new Promise<void>((r) => window.setTimeout(r, 4));
        if (encoderError) throw encoderError;
      }

      const elapsedMs = (frameIdx / REELS_FPS) * 1000;
      compositeReelsFrame(ctx, W, H, slideCanvases, elapsedMs);

      const timestampUs = Math.round((frameIdx * 1_000_000) / REELS_FPS);
      const durationUs = Math.round(1_000_000 / REELS_FPS);
      const frame = new VideoFrame(canvas, { timestamp: timestampUs, duration: durationUs });
      try {
        const isKey = keyFrames.has(frameIdx) || frameIdx % (REELS_FPS * 2) === 0;
        encoder.encode(frame, { keyFrame: isKey });
      } finally {
        frame.close();
      }

      if (frameIdx % 6 === 0) {
        onProgress?.(Math.min(97, Math.round((frameIdx / totalFrames) * 97)));
        await new Promise<void>((r) => window.setTimeout(r, 0));
      }
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
  } finally {
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }

  if (!avcDecoderConfigRecord || samples.length === 0) {
    throw new Error('Metadados avcC ausentes ao gerar vídeo MP4.');
  }

  onProgress?.(99);
  const mp4Bytes = buildSingleTrackAvcMp4({
    width: W,
    height: H,
    timescale: 90000,
    avcDecoderConfigRecord,
    samples,
  });
  onProgress?.(100);
  return new Blob([mp4Bytes.buffer as ArrayBuffer], { type: 'video/mp4' });
}

async function encodeReelsWithMediaRecorder(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  slideCanvases: HTMLCanvasElement[],
  onProgress?: (pct: number) => void
): Promise<{ blob: Blob; ext: 'mp4' | 'webm' }> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Gravação de vídeo não suportada neste navegador.');
  }
  if (typeof canvas.captureStream !== 'function') {
    throw new Error('Captura de stream em canvas indisponível neste navegador.');
  }

  const mimeCandidates = [
    'video/mp4;codecs=avc1.64002a',
    'video/mp4;codecs=avc1.640028',
    'video/mp4;codecs=avc1.4d002a',
    'video/webm;codecs=vp9',
    'video/mp4',
    'video/webm;codecs=vp8',
    'video/webm',
  ];
  const selectedMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
  const ext: 'mp4' | 'webm' = selectedMime.includes('mp4') ? 'mp4' : 'webm';

  compositeReelsFrame(ctx, W, H, slideCanvases, 0);

  const manualStream = canvas.captureStream(0);
  const videoTrack = manualStream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;
  const supportsManualFrame = Boolean(videoTrack && typeof videoTrack.requestFrame === 'function');
  const stream = supportsManualFrame
    ? manualStream
    : (() => {
        manualStream.getTracks().forEach((t) => t.stop());
        return canvas.captureStream(REELS_FPS);
      })();

  const recorder = selectedMime
    ? new MediaRecorder(stream, { mimeType: selectedMime, videoBitsPerSecond: REELS_BITRATE_BPS })
    : new MediaRecorder(stream, { videoBitsPerSecond: REELS_BITRATE_BPS });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopPromise = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: selectedMime || `video/${ext}` }));
    };
    recorder.onerror = () => reject(new Error('Falha ao gravar vídeo Reels.'));
  });

  const totalDurationMs = getReelsTotalDurationMs();
  const activeTrack = stream.getVideoTracks()[0] as
    | (MediaStreamTrack & { requestFrame?: () => void })
    | undefined;

  recorder.start();
  if (supportsManualFrame) {
    activeTrack?.requestFrame?.();
  }

  const startMs = performance.now();
  await new Promise<void>((resolve) => {
    const tick = () => {
      const elapsed = performance.now() - startMs;
      if (elapsed >= totalDurationMs) {
        compositeReelsFrame(ctx, W, H, slideCanvases, totalDurationMs);
        if (supportsManualFrame) activeTrack?.requestFrame?.();
        onProgress?.(100);
        resolve();
        return;
      }
      compositeReelsFrame(ctx, W, H, slideCanvases, elapsed);
      if (supportsManualFrame) activeTrack?.requestFrame?.();
      onProgress?.(Math.min(99, Math.round((elapsed / totalDurationMs) * 100)));
      window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  });

  if (recorder.state !== 'inactive') {
    recorder.stop();
  }
  stream.getTracks().forEach((t) => t.stop());

  const blob = await stopPromise;
  return { blob, ext };
}

export async function exportPanoramaReelsVideo(
  data: PanoramaExportData,
  siteBase: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const logoImg = await loadImageSafe(`${siteBase}/img/logo-transparent.png`);

  const W = 1080;
  const H = 1920;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto 2D indisponível.');

  const slideCanvases = preRenderReelsSlideCanvases(W, H, data, logoImg);
  const baseSlug = `reels_panorama_${sanitizePeriodSlug(data)}`;

  try {
    const mp4Blob = await encodeReelsWithWebCodecs(
      canvas,
      ctx,
      W,
      H,
      slideCanvases,
      onProgress
    );
    return triggerBlobDownload(mp4Blob, `${baseSlug}.mp4`);
  } catch (webCodecsErr) {
    console.warn('[PanoramaReels] Fallback para MediaRecorder High Profile:', webCodecsErr);
    onProgress?.(0);
    const { blob, ext } = await encodeReelsWithMediaRecorder(
      canvas,
      ctx,
      W,
      H,
      slideCanvases,
      onProgress
    );
    return triggerBlobDownload(blob, `${baseSlug}.${ext}`);
  }
}


export async function exportPanoramaRankingCard4kPng(
  data: PanoramaExportData,
  darkTheme = false
): Promise<string> {
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }

  const stations = data.rankingEstacoes || [];
  const cols = stations.length <= 2 ? Math.max(1, stations.length) : 3;
  const rows = Math.max(1, Math.ceil(stations.length / cols));

  // Resolucao 4K UHD (3840 px de largura; fator 3x sobre base 1280 px fiel ao painel na tela)
  const W = 3840;
  const outerMargin = 48;
  const panelW = W - outerMargin * 2;
  const panelPadX = 66;
  const panelPadY = 60;
  const headerH = 96;
  const gridGap = 36;
  const cardH = 442;
  const panelH = panelPadY * 2 + headerH + rows * cardH + Math.max(0, rows - 1) * gridGap;
  const H = panelH + outerMargin * 2;

  const { canvas, ctx } = createHiResExportCanvas(W, H, 1.5);

  const palette = darkTheme
    ? {
        pageBg: '#05080F',
        panelBg: '#0B1324',
        panelBorder: '#233354',
        cardBg: '#14213D',
        cardBorder: '#233354',
        titleText: '#FFFFFF',
        subText: 'rgba(229, 229, 229, 0.72)',
        labelText: 'rgba(229, 229, 229, 0.78)',
        mutedText: 'rgba(229, 229, 229, 0.62)',
        totalText: '#FF8244',
        daysText: '#FF8244',
        barTrack: '#1E293B',
        divider: 'rgba(35, 51, 84, 0.85)',
      }
    : {
        pageBg: '#FFFFFF',
        panelBg: '#F7F8FA',
        panelBorder: '#E5E5E5',
        cardBg: '#FFFFFF',
        cardBorder: '#E5E5E5',
        titleText: '#14213D',
        subText: '#64748B',
        labelText: '#475569',
        mutedText: '#64748B',
        totalText: '#14213D',
        daysText: '#14213D',
        barTrack: '#F1F5F9',
        divider: '#F1F5F9',
      };

  // Fundo externo limpo
  ctx.fillStyle = palette.pageBg;
  ctx.fillRect(0, 0, W, H);

  // Painel principal (#F7F8FA / borda #E5E5E5 arredondado)
  roundRectPath(ctx, outerMargin, outerMargin, panelW, panelH, 38);
  ctx.fillStyle = palette.panelBg;
  ctx.fill();
  ctx.strokeStyle = palette.panelBorder;
  ctx.lineWidth = 3;
  ctx.stroke();

  // Cabecalho do painel
  const headerBaselineY = outerMargin + panelPadY + 42;
  ctx.fillStyle = palette.titleText;
  ctx.font = '600 42px Inter, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(
    `Ranking Pluviométrico por Estação (${data.labelPeriodo})`,
    outerMargin + panelPadX,
    headerBaselineY
  );

  ctx.fillStyle = palette.subText;
  ctx.font = '500 36px "JetBrains Mono", monospace';
  ctx.textAlign = 'right';
  ctx.fillText(
    `${stations.length} ${stations.length === 1 ? 'estação monitorada' : 'estações monitoradas'}`,
    outerMargin + panelW - panelPadX,
    headerBaselineY
  );
  ctx.textAlign = 'left';

  // Grade 3 colunas com cards fidedignos ao print
  const gridStartX = outerMargin + panelPadX;
  const gridStartY = outerMargin + panelPadY + headerH;
  const innerGridW = panelW - panelPadX * 2;
  const cardW = (innerGridW - gridGap * (cols - 1)) / cols;
  const maxRain = Math.max(0.1, data.maiorEstacaoChuva || 1);
  const diaSuffix = data.totalDias === 1 ? 'dia' : 'dias';

  stations.forEach((st, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = gridStartX + col * (cardW + gridGap);
    const cy = gridStartY + row * (cardH + gridGap);
    const cardPadX = 40;
    const cardPadTop = 58;

    roundRectPath(ctx, cx, cy, cardW, cardH, 28);
    ctx.fillStyle = palette.cardBg;
    ctx.fill();
    ctx.strokeStyle = palette.cardBorder;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Linha 1: Posicao + Nome da Estacao | Total mm
    const row1Y = cy + cardPadTop;
    const totalStr = `${st.chuva_mm.toFixed(1)} mm`;
    ctx.font = '700 40px "JetBrains Mono", monospace';
    const totalW = ctx.measureText(totalStr).width;
    ctx.textAlign = 'right';
    ctx.fillStyle = palette.totalText;
    ctx.fillText(totalStr, cx + cardW - cardPadX, row1Y);
    ctx.textAlign = 'left';

    const rankStr = `${idx + 1}º`;
    ctx.font = '700 40px Inter, sans-serif';
    ctx.fillStyle = '#FF8244';
    ctx.fillText(rankStr, cx + cardPadX, row1Y);
    const rankW = ctx.measureText(rankStr).width + 20;

    ctx.font = '600 40px Inter, sans-serif';
    ctx.fillStyle = palette.titleText;
    const availNameW = cardW - cardPadX * 2 - rankW - totalW - 28;
    let stName = st.nome;
    while (ctx.measureText(stName).width > availNameW && stName.length > 6) {
      stName = `${stName.slice(0, -2)}…`;
    }
    ctx.fillText(stName, cx + cardPadX + rankW, row1Y);

    // Barra de progresso laranja (#FF8244) alinhada igualmente em todos os cards
    const barY = row1Y + 34;
    const barW = cardW - cardPadX * 2;
    const barH = 20;
    roundRectPath(ctx, cx + cardPadX, barY, barW, barH, 10);
    ctx.fillStyle = palette.barTrack;
    ctx.fill();

    const pct = Math.min(1, Math.max(0.015, st.chuva_mm / maxRain));
    if (st.chuva_mm > 0) {
      roundRectPath(ctx, cx + cardPadX, barY, Math.max(20, barW * pct), barH, 10);
      ctx.fillStyle = '#FF8244';
      ctx.fill();
    }

    // Divisor sutil abaixo da barra
    const divY = barY + barH + 34;
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx + cardPadX, divY);
    ctx.lineTo(cx + cardW - cardPadX, divY);
    ctx.stroke();

    // Metadados (Dia mais chuvoso, Dias com chuva, Rajada maxima)
    const line1Y = divY + 52;
    const lineStep = 58;

    const wettestTxt =
      st.dia_mais_chuvoso_mm > 0 && st.dia_mais_chuvoso_label
        ? `${st.dia_mais_chuvoso_label} (${st.dia_mais_chuvoso_mm.toFixed(1)} mm)`
        : 'Sem chuva';

    ctx.font = '500 34px Inter, sans-serif';
    ctx.fillStyle = palette.labelText;
    ctx.fillText('Dia mais chuvoso:', cx + cardPadX, line1Y);
    ctx.font = '600 34px "JetBrains Mono", monospace';
    ctx.fillStyle = palette.titleText;
    ctx.textAlign = 'right';
    ctx.fillText(wettestTxt, cx + cardW - cardPadX, line1Y);
    ctx.textAlign = 'left';

    const line2Y = line1Y + lineStep;
    ctx.font = '500 34px Inter, sans-serif';
    ctx.fillStyle = palette.labelText;
    ctx.fillText('Dias com chuva:', cx + cardPadX, line2Y);
    ctx.font = '600 34px "JetBrains Mono", monospace';
    ctx.fillStyle = palette.daysText;
    ctx.textAlign = 'right';
    ctx.fillText(`${st.dias_chuva} de ${data.totalDias} ${diaSuffix}`, cx + cardW - cardPadX, line2Y);
    ctx.textAlign = 'left';

    let nextMetaY = line2Y + lineStep;
    if ((st.vento_max_kmh ?? 0) > 0) {
      ctx.font = '500 34px Inter, sans-serif';
      ctx.fillStyle = palette.mutedText;
      ctx.fillText('Vento sustentado máx:', cx + cardPadX, nextMetaY);
      ctx.font = '600 34px "JetBrains Mono", monospace';
      ctx.fillStyle = palette.titleText;
      ctx.textAlign = 'right';
      ctx.fillText(`${(st.vento_max_kmh ?? 0).toFixed(1)} km/h`, cx + cardW - cardPadX, nextMetaY);
      ctx.textAlign = 'left';
      nextMetaY += lineStep;
    }
    if (st.rajada_max_kmh > 0) {
      ctx.font = '500 34px Inter, sans-serif';
      ctx.fillStyle = palette.mutedText;
      ctx.fillText('Rajada máxima:', cx + cardPadX, nextMetaY);
      ctx.font = '600 34px "JetBrains Mono", monospace';
      ctx.fillStyle = '#FF8244';
      ctx.textAlign = 'right';
      ctx.fillText(`${st.rajada_max_kmh.toFixed(1)} km/h`, cx + cardW - cardPadX, nextMetaY);
      ctx.textAlign = 'left';
    }
  });

  const slug = sanitizePeriodSlug(data);
  return exportCanvasToPngDownload(canvas, `ranking_estacoes_${slug}_4k.png`);
}
