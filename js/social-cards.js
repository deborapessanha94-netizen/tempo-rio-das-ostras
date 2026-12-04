/**
 * Gerador de Imagens para Redes Sociais (Post Feed & Stories do Instagram)
 * Sincronizado em tempo real com os valores exatos do site no momento da visualização/download.
 * Canal Oficial: @tempoemriodasostras
 *
 * v194:
 * - Card Oficial do TEMPO AGORA completo (temperatura, sensação, céu, condição, mini-mapa e 8 métricas)
 * - Padrão rigoroso de cores IDÊNTICO para Tempo Agora, Chuva e Vento
 * - Modo Escuro Oficial: #020b18, números em ciano luminoso #38bdf8, títulos em gradiente #5eead4 -> #00c2ff
 * - Modo Claro Nórdico: cerâmica #f4f1ea, cartões brancos, números em terracota #ea580c e texto preto
 * - Suporte a Post Feed (1080x1350) e Stories (1080x1920)
 * - Integração nativa com compartilhamento mobile (navigator.share / salvar na galeria)
 */

export const socialState = {
  format: 'post', // 'post' (1080x1350) ou 'story' (1080x1920)
  cardTheme: 'nordic', // 'nordic' (Paleta Clara Oficial da Página) ou 'dark' (Escura Noturna Oficial)
  activeTab: 'tempo', // 'tempo' (Tempo Agora), 'chuva' ou 'vento'

  // Filtro padrão de estações para Chuva e Vento: APENAS ATIVAS
  filterMode: 'active', // 'active' (apenas ativas online) ou 'all' (todas as 10)

  // Estados de Chuva:
  horizon: '24h',
  horizonHours: 24.0,
  isHoje: false,
  isCustomPeriod: false,
  customStartLocal: '',
  customEndLocal: '',
  selectedStationCodes: new Set(),
  stationFilterText: '',

  // Estados de Vento & Rajadas:
  windMetric: 'hoje', // 'hoje' (máximas do dia), '24h', 'agora'

  // Dados consolidados:
  stationsData: [],
  chipsDrawerOpen: false
};

// Pré-carregamento dos mapas de Rio das Ostras em HD
let preloadedMapLight = null;
let preloadedMapDark = null;
if (typeof Image !== 'undefined') {
  preloadedMapLight = new Image();
  preloadedMapLight.src = 'img/mapa_rj_marcado_hd.png';
  preloadedMapDark = new Image();
  preloadedMapDark.src = 'img/mapa_rj_marcado_hd_dark.png';
}

function round1(val, fallback = 0.0) {
  if (val === null || val === undefined || val === '' || isNaN(Number(val))) return fallback;
  return Math.round(Number(val) * 10) / 10;
}

function formatDec1(val) {
  const num = round1(val, 0.0);
  return num.toFixed(1).replace('.', ',');
}

function getBrtDateTimeBoundsSocial() {
  const fmt = (ms) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const g = (t) => parts.find((p) => p.type === t)?.value || '00';
    const hh = g('hour') === '24' ? '00' : g('hour');
    return {
      date: `${g('year')}-${g('month')}-${g('day')}`,
      hhmm: `${hh}:${g('minute')}`,
    };
  };
  const nowMs = Date.now();
  const today = fmt(nowMs);
  const yesterday = fmt(nowMs - 24 * 3600 * 1000);
  return {
    yesterday18: `${yesterday.date}T18:00`,
    today18: `${today.date}T18:00`,
    today00: `${today.date}T00:00`,
    yesterday00: `${yesterday.date}T00:00`,
    yesterday2359: `${yesterday.date}T23:59`,
    nowLocal: `${today.date}T${today.hhmm}`,
  };
}

function parseBrtLocalMsSocial(dtLocal) {
  const s = String(dtLocal || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return NaN;
  return Date.parse(`${s.slice(0, 16)}:00-03:00`);
}

function formatShortBrtRangeSocial(startLocal, endLocal) {
  const f = (s) => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
    return m ? `${m[3]}/${m[2]} ${m[4]}` : (s || '--');
  };
  return `${f(startLocal)} → ${f(endLocal)}`;
}

function ensureSocialCustomDates() {
  const b = getBrtDateTimeBoundsSocial();
  if (!socialState.customStartLocal) socialState.customStartLocal = b.yesterday18;
  if (!socialState.customEndLocal) socialState.customEndLocal = b.today18;
}

function isSocialModalOpen() {
  if (typeof document === 'undefined') return false;
  const modal = document.getElementById('modal-social-chuva');
  return Boolean(modal && !modal.classList.contains('hidden'));
}

export function getStationWindAndGust(st, allStations) {
  const v = round1(st?.vento_atual, 0.0);
  const r = round1(st?.rajada_atual ?? v, v);
  return {
    vento: v,
    rajada: Math.max(r, v),
    ventoStr: formatDec1(v),
    rajadaStr: formatDec1(Math.max(r, v))
  };
}

export function setSocialStationsData(data) {
  if (!data) return;
  if (Array.isArray(data)) {
    socialState.stationsData = data;
  } else if (data.estacoes && Array.isArray(data.estacoes)) {
    socialState.stationsData = data.estacoes;
  }
  if (isSocialModalOpen()) {
    renderSocialStationChips();
    renderSocialCanvas();
  }
}

export async function syncFromLiveSiteNow(full = false) {
  try {
    const needsBuckets = typeof window !== 'undefined' && socialState.isCustomPeriod && typeof window.hasStationRainBuckets === 'function' && !window.hasStationRainBuckets();
    if (!full && !needsBuckets && typeof window !== 'undefined' && typeof window.getLiveStationsForSocial === 'function') {
      const liveData = window.getLiveStationsForSocial();
      if (Array.isArray(liveData) && liveData.length > 0) {
        socialState.stationsData = liveData;
        return;
      }
    }

    if (typeof window !== 'undefined' && typeof window.syncLiveStationsTelemetry === 'function') {
      await window.syncLiveStationsTelemetry(true, !full);
      if (typeof window.getLiveStationsForSocial === 'function') {
        const refreshed = window.getLiveStationsForSocial();
        if (Array.isArray(refreshed) && refreshed.length > 0) {
          socialState.stationsData = refreshed;
          return;
        }
      }
    }

    if (typeof window !== 'undefined' && window.state && Array.isArray(window.state.stationsData) && window.state.stationsData.length > 0) {
      socialState.stationsData = window.state.stationsData;
      return;
    }

    const res = await fetch(`data/acumulados_estacoes.json?t=${Date.now()}`);
    if (res.ok) {
      const json = await res.json();
      if (json && json.estacoes) {
        socialState.stationsData = json.estacoes;
      }
    }
  } catch (e) {
    console.warn('[Social Cards] Aviso ao sincronizar telemetria:', e);
  }
}

export function openSocialModalTempoAgora() {
  openSocialModalWithTab('tempo');
}

export function openSocialModalChuva(horizon = '24h') {
  if (horizon && typeof horizon === 'object' && horizon.mode === 'custom') {
    ensureSocialCustomDates();
    if (horizon.startLocal) socialState.customStartLocal = horizon.startLocal;
    if (horizon.endLocal) socialState.customEndLocal = horizon.endLocal;
    socialState.isCustomPeriod = true;
    socialState.isHoje = false;
  } else if (typeof horizon === 'string' && horizon.trim()) {
    const parsed = parseUserQuery(horizon);
    if (parsed) {
      socialState.isCustomPeriod = false;
      socialState.isHoje = parsed.isHoje;
      socialState.horizonHours = parsed.hours;
      socialState.horizon = parsed.isHoje ? 'hoje' : `${parsed.hours}h`;
    }
  }
  syncSocialChuvaControlsUI();
  openSocialModalWithTab('chuva');
  if (socialState.isCustomPeriod && typeof window !== 'undefined' && typeof window.hasStationRainBuckets === 'function' && !window.hasStationRainBuckets()) {
    syncFromLiveSiteNow(true).then(() => renderSocialCanvas());
  }
}

export function openSocialModalVento() {
  openSocialModalWithTab('vento');
}

export function openSocialModalSemanal() {
  openSocialModalWithTab('semanal');
}

export async function openSocialModalWithTab(tab = 'tempo') {
  const modal = document.getElementById('modal-social-chuva');
  if (!modal) return;

  modal.classList.remove('hidden');
  document.body.style.overflow = 'hidden';

  // Sincroniza dados mais recentes
  syncFromLiveSiteNow(false);

  setSocialTab(tab);

  // Inicializa formato e tema
  updateFormatButtons(socialState.format);
  updateThemeButtons(socialState.cardTheme);

  renderSocialCanvas();

  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function closeSocialModalChuva() {
  const modal = document.getElementById('modal-social-chuva');
  if (modal) modal.classList.add('hidden');
  document.body.style.overflow = '';
}

export function parseUserQuery(query) {
  if (!query) return null;
  const clean = String(query).toLowerCase().trim();

  if (/^(hoje|today|00h|desde\s*00h)/i.test(clean)) {
    return { isHoje: true, hours: 24.0, label: 'Hoje (desde 00h)' };
  }

  const hourMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*(?:horas?|h\b)/i);
  if (hourMatch) {
    const val = parseFloat(hourMatch[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return { isHoje: false, hours: val, label: `${val} horas` };
    }
  }

  const dayMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*(?:dias?|d\b)/i);
  if (dayMatch) {
    const val = parseFloat(dayMatch[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      const h = val * 24.0;
      return { isHoje: false, hours: h, label: `${h} horas` };
    }
  }

  const numOnly = clean.match(/^(\d+(?:[.,]\d+)?)$/);
  if (numOnly) {
    const val = parseFloat(numOnly[1].replace(',', '.'));
    if (!isNaN(val) && val > 0) {
      return { isHoje: false, hours: val, label: `${val} horas` };
    }
  }

  return null;
}

export function getStationRainForSocial(station, horizon, customHours) {
  if (!station) return 0.0;

  if (socialState.isCustomPeriod) {
    const startMs = parseBrtLocalMsSocial(socialState.customStartLocal);
    const endMs = parseBrtLocalMsSocial(socialState.customEndLocal);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      return null;
    }
    if (typeof window !== 'undefined' && typeof window.computeStationRainInRange === 'function') {
      const hist = window.state?.historicoDataset || null;
      const val = window.computeStationRainInRange(station.codigo, startMs, endMs, hist);
      return val === null || val === undefined ? null : round1(val, 0.0);
    }
    return null;
  }

  if (socialState.isHoje || horizon === 'hoje') {
    if (station.chuva_hoje !== undefined && station.chuva_hoje !== null) {
      return round1(station.chuva_hoje, 0.0);
    }
  }

  const hrs = customHours !== undefined && customHours !== null
    ? Number(customHours)
    : (socialState.horizonHours || 24.0);

  return calculateStationRain(station, hrs);
}

export function calculateStationRain(station, hours) {
  if (!station) return 0.0;
  const h = Math.max(0.1, Number(hours) || 24.0);

  const hRound = Math.round(h);
  if (typeof window !== 'undefined' && typeof window.getStationRainForMetric === 'function') {
    const fromSite = window.getStationRainForMetric(station, `${hRound}h`);
    if (fromSite !== null && fromSite !== undefined && !isNaN(Number(fromSite)) && Number(fromSite) >= 0) {
      return round1(fromSite, 0.0);
    }
  }

  const keyExact = `chuva_${hRound}h`;
  if (station[keyExact] !== undefined && station[keyExact] !== null && !isNaN(Number(station[keyExact]))) {
    return round1(station[keyExact], 0.0);
  }

  const knownHorizons = [
    { h: 1, val: Number(station.chuva_1h ?? 0) },
    { h: 4, val: Number(station.chuva_4h ?? station.chuva_1h ?? 0) },
    { h: 6, val: Number(station.chuva_6h ?? station.chuva_4h ?? 0) },
    { h: 12, val: Number(station.chuva_12h ?? station.chuva_6h ?? 0) },
    { h: 24, val: Number(station.chuva_24h ?? station.chuva_hoje ?? 0) },
    { h: 36, val: Number(station.chuva_36h ?? station.chuva_24h ?? 0) },
    { h: 48, val: Number(station.chuva_48h ?? station.chuva_36h ?? 0) },
    { h: 96, val: Number(station.chuva_96h ?? station.chuva_48h ?? 0) }
  ];

  if (h <= knownHorizons[0].h) {
    const ratio = h / knownHorizons[0].h;
    return round1(knownHorizons[0].val * ratio, 0.0);
  }

  for (let i = 0; i < knownHorizons.length - 1; i++) {
    const lower = knownHorizons[i];
    const upper = knownHorizons[i + 1];
    if (h >= lower.h && h <= upper.h) {
      const frac = (h - lower.h) / (upper.h - lower.h);
      const interpolated = lower.val + (upper.val - lower.val) * frac;
      return round1(interpolated, lower.val);
    }
  }

  const last = knownHorizons[knownHorizons.length - 1];
  return round1(last.val, 0.0);
}

/**
 * Alterna entre as abas: 'tempo' (Tempo Agora), 'chuva' (Chuva) ou 'vento' (Vento & Rajadas)
 */
export function setSocialTab(tab) {
  if (tab !== 'chuva' && tab !== 'vento' && tab !== 'tempo' && tab !== 'semanal') return;
  socialState.activeTab = tab;

  const btnTempo = document.getElementById('social-tab-btn-tempo');
  const btnChuva = document.getElementById('social-tab-btn-chuva');
  const btnVento = document.getElementById('social-tab-btn-vento');
  const btnSemanal = document.getElementById('social-tab-btn-semanal');
  
  const activeClass = 'flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center justify-center gap-1.5 transition whitespace-nowrap';
  const inactiveClass = 'flex-1 sm:flex-initial px-3 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-[#f8fafc] hover:bg-[#ffebe4] border border-[#cbd5e1] text-black cursor-pointer flex items-center justify-center gap-1.5 transition whitespace-nowrap';

  if (btnTempo) btnTempo.className = tab === 'tempo' ? activeClass : inactiveClass;
  if (btnChuva) btnChuva.className = tab === 'chuva' ? activeClass : inactiveClass;
  if (btnVento) btnVento.className = tab === 'vento' ? activeClass : inactiveClass;
  if (btnSemanal) btnSemanal.className = tab === 'semanal' ? activeClass : inactiveClass;

  const cChuva = document.getElementById('social-controls-chuva');
  const cVento = document.getElementById('social-controls-vento');
  const cFilter = document.getElementById('social-filter-station-group');

  if (cChuva) {
    if (tab === 'chuva') cChuva.classList.remove('hidden');
    else cChuva.classList.add('hidden');
  }
  if (cVento) {
    if (tab === 'vento') cVento.classList.remove('hidden');
    else cVento.classList.add('hidden');
  }
  if (cFilter) {
    if (tab === 'tempo' || tab === 'semanal') cFilter.classList.add('hidden');
    else cFilter.classList.remove('hidden');
  }

  const titleEl = document.getElementById('social-modal-title');
  const subEl = document.getElementById('social-modal-subtitle');
  if (titleEl) {
    if (tab === 'tempo') titleEl.innerText = 'Exportar Card Oficial do Tempo Agora';
    else if (tab === 'vento') titleEl.innerText = 'Exportar Card Oficial de Ventos & Rajadas';
    else if (tab === 'semanal') titleEl.innerText = 'Exportar Card Oficial do Panorama Semanal (7 Dias)';
    else titleEl.innerText = 'Exportar Card Oficial de Chuva';
  }
  if (subEl) {
    if (tab === 'tempo') {
      subEl.innerText = 'Condições completas do tempo em Rio das Ostras em tempo real para Post e Stories';
    } else if (tab === 'vento') {
      subEl.innerText = 'Maiores ventos e rajadas registradas pela rede municipal em tempo real';
    } else if (tab === 'semanal') {
      subEl.innerText = 'Resumo semanal de 7 dias com vento, rajadas, chuva, sistemas atuantes e riscos de extremos';
    } else {
      subEl.innerText = 'Acumulados da rede municipal em tempo real para Post e Stories';
    }
  }

  updateDownloadButtonLabel();
  renderSocialCanvas();
}

function getSocialSafeScale(logicalW, logicalH, desiredScale = 3) {
  const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const maxDim = isIos ? 4096 : 8192;
  const maxPixels = isIos ? 15500000 : 24000000;
  const candidates = [desiredScale, 3, 2.5, 2, 1.5, 1.25, 1]
    .filter((s, i, arr) => s > 0 && s <= desiredScale && arr.indexOf(s) === i)
    .sort((a, b) => b - a);
  for (const factor of candidates) {
    const w = Math.round(logicalW * factor);
    const h = Math.round(logicalH * factor);
    if (w <= maxDim && h <= maxDim && w * h <= maxPixels) {
      return factor;
    }
  }
  return 1;
}

async function waitSocialAssetsReady() {
  if (typeof document !== 'undefined' && document.fonts && document.fonts.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }
  const imgs = [preloadedMapLight, preloadedMapDark];
  await Promise.all(
    imgs.map((img) => {
      if (!img || img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        const done = () => resolve();
        img.addEventListener('load', done, { once: true });
        img.addEventListener('error', done, { once: true });
        setTimeout(done, 1500);
      });
    })
  );
}

function updateDownloadButtonLabel() {
  const btn = document.getElementById('social-download-main-btn');
  if (!btn) return;
  const isStory = socialState.format === 'story';
  const h = isStory ? 1920 : 1350;
  const sc = getSocialSafeScale(1080, h, 3);
  const fmtText = isStory
    ? `Stories Ultra HD (${Math.round(1080 * sc)}x${Math.round(1920 * sc)})`
    : `Post Feed Ultra HD (${Math.round(1080 * sc)}x${Math.round(1350 * sc)})`;
  
  if (socialState.activeTab === 'tempo') {
    btn.innerHTML = `<i data-lucide="download" class="w-4 h-4 text-black"></i><span>Baixar Card do Tempo Agora (${fmtText})</span>`;
  } else if (socialState.activeTab === 'vento') {
    btn.innerHTML = `<i data-lucide="download" class="w-4 h-4 text-black"></i><span>Baixar Card de Ventos & Rajadas (${fmtText})</span>`;
  } else if (socialState.activeTab === 'semanal') {
    btn.innerHTML = `<i data-lucide="download" class="w-4 h-4 text-black"></i><span>Baixar Card Semanal (7 Dias) (${fmtText})</span>`;
  } else {
    btn.innerHTML = `<i data-lucide="download" class="w-4 h-4 text-black"></i><span>Baixar Card de Chuva (${fmtText})</span>`;
  }
  btn.className = 'flex-1 sm:flex-initial px-5 py-2.5 rounded-xl font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs hover:bg-[#ffd9cb] active:scale-95 flex items-center justify-center gap-2 cursor-pointer text-xs sm:text-sm transition';
  
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function setSocialWindMetric(metric) {
  if (!['hoje', '24h', 'agora'].includes(metric)) return;
  socialState.windMetric = metric;

  const btnHoje = document.getElementById('social-wind-btn-hoje');
  const btn24h = document.getElementById('social-wind-btn-24h');
  const btnAgora = document.getElementById('social-wind-btn-agora');

  [
    { el: btnHoje, id: 'hoje' },
    { el: btn24h, id: '24h' },
    { el: btnAgora, id: 'agora' }
  ].forEach(b => {
    if (!b.el) return;
    if (b.id === metric) {
      b.el.className = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center gap-1.5 transition';
    } else {
      b.el.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-[#ffebe4] border border-[#cbd5e1] text-black cursor-pointer transition shadow-2xs flex items-center gap-1.5';
    }
  });

  renderSocialCanvas();
}

function syncSocialChuvaControlsUI() {
  if (typeof document === 'undefined') return;
  const inputEl = document.getElementById('social-custom-hours-input');
  const btnHoje = document.getElementById('social-btn-toggle-hoje');
  const btnPeriodo = document.getElementById('social-btn-toggle-periodo');
  const periodBox = document.getElementById('social-custom-period-box');
  const startEl = document.getElementById('social-custom-start-input');
  const endEl = document.getElementById('social-custom-end-input');
  const statusEl = document.getElementById('social-custom-period-status');

  const activeBtnClass = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black cursor-pointer transition shadow-xs flex items-center gap-1.5';
  const inactiveBtnClass = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white hover:bg-[#ffebe4] border border-[#cbd5e1] text-black cursor-pointer transition shadow-2xs flex items-center gap-1.5';

  if (inputEl && !socialState.isCustomPeriod && !socialState.isHoje) {
    inputEl.value = String(socialState.horizonHours || 24);
  }
  if (btnHoje) {
    btnHoje.className = (!socialState.isCustomPeriod && socialState.isHoje) ? activeBtnClass : inactiveBtnClass;
  }
  if (btnPeriodo) {
    btnPeriodo.className = socialState.isCustomPeriod ? activeBtnClass : inactiveBtnClass;
  }
  if (periodBox) {
    if (socialState.isCustomPeriod) {
      periodBox.classList.remove('hidden');
      ensureSocialCustomDates();
      if (startEl && startEl.value !== socialState.customStartLocal) startEl.value = socialState.customStartLocal;
      if (endEl && endEl.value !== socialState.customEndLocal) endEl.value = socialState.customEndLocal;

      const b = getBrtDateTimeBoundsSocial();
      const presetMap = [
        { id: 'social-preset-18-18', s: b.yesterday18, e: b.today18 },
        { id: 'social-preset-hoje', s: b.today00, e: b.nowLocal },
        { id: 'social-preset-ontem', s: b.yesterday00, e: b.yesterday2359 },
      ];
      presetMap.forEach((p) => {
        const el = document.getElementById(p.id);
        if (!el) return;
        const match = socialState.customStartLocal === p.s && socialState.customEndLocal === p.e;
        el.className = match
          ? 'px-2.5 py-1 rounded-lg text-[11px] font-mono font-black bg-[#ffebe4] border border-[#f07a53] text-black cursor-pointer transition'
          : 'px-2.5 py-1 rounded-lg text-[11px] font-mono font-bold bg-white hover:bg-[#ffebe4] border border-[#cbd5e1] text-black cursor-pointer transition';
      });

      if (statusEl) {
        const sMs = parseBrtLocalMsSocial(socialState.customStartLocal);
        const eMs = parseBrtLocalMsSocial(socialState.customEndLocal);
        if (Number.isFinite(sMs) && Number.isFinite(eMs) && eMs > sMs) {
          statusEl.className = 'text-[11px] font-mono font-bold text-slate-700';
          statusEl.textContent = `Janela BRT: ${formatShortBrtRangeSocial(socialState.customStartLocal, socialState.customEndLocal)}`;
        } else {
          statusEl.className = 'text-[11px] font-mono font-bold text-rose-600';
          statusEl.textContent = 'A data/hora final deve ser posterior à inicial.';
        }
      }
    } else {
      periodBox.classList.add('hidden');
    }
  }
}

export function handleSocialHoursInput(val) {
  const parsed = parseUserQuery(val);
  if (!parsed) return;

  socialState.isCustomPeriod = false;
  socialState.isHoje = parsed.isHoje;
  socialState.horizonHours = parsed.hours;
  socialState.horizon = parsed.isHoje ? 'hoje' : `${parsed.hours}h`;

  syncSocialChuvaControlsUI();
  renderSocialCanvas();
}

export function toggleSocialHoje() {
  socialState.isCustomPeriod = false;
  socialState.isHoje = !socialState.isHoje;
  const inputEl = document.getElementById('social-custom-hours-input');

  if (socialState.isHoje) {
    socialState.horizon = 'hoje';
    socialState.horizonHours = 24.0;
    if (inputEl) inputEl.value = '24';
  } else {
    socialState.horizon = '24h';
    socialState.horizonHours = 24.0;
    if (inputEl) inputEl.value = '24';
  }

  syncSocialChuvaControlsUI();
  renderSocialCanvas();
}

export function toggleSocialCustomPeriod() {
  if (socialState.isCustomPeriod) {
    socialState.isCustomPeriod = false;
    socialState.isHoje = false;
    socialState.horizon = '24h';
    socialState.horizonHours = 24.0;
  } else {
    socialState.isHoje = false;
    socialState.isCustomPeriod = true;
    ensureSocialCustomDates();
    if (typeof window !== 'undefined' && typeof window.hasStationRainBuckets === 'function' && !window.hasStationRainBuckets()) {
      syncFromLiveSiteNow(true).then(() => renderSocialCanvas());
    }
  }
  syncSocialChuvaControlsUI();
  renderSocialCanvas();
}

export function applySocialCustomPreset(preset) {
  const b = getBrtDateTimeBoundsSocial();
  if (preset === '18_18') {
    socialState.customStartLocal = b.yesterday18;
    socialState.customEndLocal = b.today18;
  } else if (preset === 'hoje') {
    socialState.customStartLocal = b.today00;
    socialState.customEndLocal = b.nowLocal;
  } else if (preset === 'ontem') {
    socialState.customStartLocal = b.yesterday00;
    socialState.customEndLocal = b.yesterday2359;
  } else {
    ensureSocialCustomDates();
  }
  socialState.isHoje = false;
  socialState.isCustomPeriod = true;
  if (typeof window !== 'undefined' && typeof window.hasStationRainBuckets === 'function' && !window.hasStationRainBuckets()) {
    syncFromLiveSiteNow(true).then(() => renderSocialCanvas());
  }
  syncSocialChuvaControlsUI();
  renderSocialCanvas();
}

export function setSocialCustomDates(startLocal, endLocal) {
  ensureSocialCustomDates();
  if (typeof startLocal === 'string' && startLocal) {
    socialState.customStartLocal = startLocal;
  }
  if (typeof endLocal === 'string' && endLocal) {
    socialState.customEndLocal = endLocal;
  }
  socialState.isHoje = false;
  socialState.isCustomPeriod = true;
  if (typeof window !== 'undefined' && typeof window.hasStationRainBuckets === 'function' && !window.hasStationRainBuckets()) {
    syncFromLiveSiteNow(true).then(() => renderSocialCanvas());
  }
  syncSocialChuvaControlsUI();
  renderSocialCanvas();
}

export function setSocialHorizon(h) {
  handleSocialHoursInput(h);
}

export function setSocialCardTheme(theme) {
  if (theme !== 'dark' && theme !== 'nordic') return;
  socialState.cardTheme = theme;
  updateThemeButtons(theme);
  renderSocialCanvas();
}

function updateThemeButtons(theme) {
  const btnNordic = document.getElementById('social-theme-btn-nordic');
  const btnDark = document.getElementById('social-theme-btn-dark');

  if (btnNordic && btnDark) {
    if (theme === 'nordic') {
      btnNordic.className = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center gap-1 transition';
      btnDark.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center gap-1 transition';
    } else {
      btnDark.className = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#0284c7] border-2 border-[#38bdf8] text-white shadow-xs cursor-pointer flex items-center gap-1 transition';
      btnNordic.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center gap-1 transition';
    }
  }
}

export function setSocialStationsFilter(mode) {
  if (mode !== 'all' && mode !== 'active') return;
  socialState.filterMode = mode;

  const btnAll = document.getElementById('social-btn-filter-all');
  const btnActive = document.getElementById('social-btn-filter-active');

  if (btnAll && btnActive) {
    if (mode === 'all') {
      btnAll.className = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center gap-1 transition';
      btnActive.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center gap-1 transition';
    } else {
      btnActive.className = 'px-3 py-1.5 rounded-xl text-xs font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center gap-1 transition';
      btnAll.className = 'px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center gap-1 transition';
    }
  }

  renderSocialStationChips();
  renderSocialCanvas();
}

export function toggleSocialChipsDrawer() {
  socialState.chipsDrawerOpen = !socialState.chipsDrawerOpen;
  const drawer = document.getElementById('social-chips-drawer');
  const icon = document.getElementById('social-chips-chevron');

  if (drawer) {
    if (socialState.chipsDrawerOpen) {
      drawer.classList.remove('hidden');
      if (icon) icon.style.transform = 'rotate(180deg)';
    } else {
      drawer.classList.add('hidden');
      if (icon) icon.style.transform = 'rotate(0deg)';
    }
  }
}

export function renderSocialStationChips() {
  const container = document.getElementById('social-station-chips');
  if (!container) return;

  let stations = (socialState.stationsData && socialState.stationsData.length > 0)
    ? [...socialState.stationsData]
    : (window.state?.acumuladosDataset?.estacoes ? [...window.state.acumuladosDataset.estacoes] : []);

  if (socialState.filterMode === 'active') {
    stations = stations.filter(s => s.online !== false);
  }

  const countEl = document.getElementById('social-selected-count');
  if (countEl) {
    const selCount = socialState.selectedStationCodes.size === 0 ? stations.length : socialState.selectedStationCodes.size;
    countEl.innerText = `${selCount} de ${stations.length} selecionadas`;
  }

  container.innerHTML = '';
  stations.forEach(st => {
    const isSelected = socialState.selectedStationCodes.size === 0 || socialState.selectedStationCodes.has(st.codigo);
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = isSelected
      ? 'px-2 py-1 rounded-lg text-[10px] font-black bg-[#ffebe4] border border-[#f07a53] text-black shadow-xs cursor-pointer transition'
      : 'px-2 py-1 rounded-lg text-[10px] font-medium bg-white text-black/60 border border-[#cbd5e1] opacity-60 cursor-pointer transition';
    chip.innerText = st.nome_curto || st.nome;
    chip.onclick = () => toggleStationSelection(st.codigo);
    container.appendChild(chip);
  });
}

export function toggleStationSelection(code) {
  if (socialState.selectedStationCodes.has(code)) {
    socialState.selectedStationCodes.delete(code);
  } else {
    socialState.selectedStationCodes.add(code);
  }
  renderSocialStationChips();
  renderSocialCanvas();
}

export function handleSocialSearch(query) {
  socialState.stationFilterText = String(query).toLowerCase().trim();
  renderSocialStationChips();
  renderSocialCanvas();
}

export async function refreshSocialStationsData() {
  const icon = document.getElementById('social-refresh-icon');
  if (icon) icon.classList.add('animate-spin');

  try {
    await syncFromLiveSiteNow(true);
    renderSocialStationChips();
    renderSocialCanvas();
  } finally {
    if (icon) icon.classList.remove('animate-spin');
  }
}

export function setSocialFormat(fmt) {
  if (fmt !== 'post' && fmt !== 'story') return;
  socialState.format = fmt;
  updateFormatButtons(fmt);
  updateDownloadButtonLabel();
  renderSocialCanvas();
}

function updateFormatButtons(fmt) {
  const btnPost = document.getElementById('social-btn-fmt-post');
  const btnStory = document.getElementById('social-btn-fmt-story');
  if (btnPost && btnStory) {
    if (fmt === 'post') {
      btnPost.className = 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center justify-center gap-1.5 transition';
      btnStory.className = 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center justify-center gap-1.5 transition';
    } else {
      btnStory.className = 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-black bg-[#ffebe4] border-2 border-[#f07a53] text-black shadow-xs cursor-pointer flex items-center justify-center gap-1.5 transition';
      btnPost.className = 'px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-bold bg-white text-black hover:bg-[#ffebe4] border border-[#cbd5e1] cursor-pointer flex items-center justify-center gap-1.5 transition';
    }
  }
}

export function toggleOnlyActive() {
  const newMode = socialState.filterMode === 'active' ? 'all' : 'active';
  setSocialStationsFilter(newMode);
}

export function renderSocialCanvas(requestedScale = 2) {
  const canvas = document.getElementById('social-export-canvas');
  if (!canvas) return 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) return 1;

  const isStory = socialState.format === 'story';
  const isDark = socialState.cardTheme === 'dark';

  const width = 1080;
  const height = isStory ? 1920 : 1350;
  const scale = getSocialSafeScale(width, height, requestedScale);
  const pxW = Math.round(width * scale);
  const pxH = Math.round(height * scale);

  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW;
    canvas.height = pxH;
  }

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, pxW, pxH);
  ctx.save();
  ctx.scale(scale, scale);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (socialState.activeTab === 'tempo') {
    renderSocialCanvasTempoAgora(canvas, ctx, width, height, isStory, isDark);
  } else if (socialState.activeTab === 'vento') {
    renderSocialCanvasVento(canvas, ctx, width, height, isStory, isDark);
  } else if (socialState.activeTab === 'semanal') {
    renderSocialCanvasSemanal(canvas, ctx, width, height, isStory, isDark);
  } else {
    renderSocialCanvasChuva(canvas, ctx, width, height, isStory, isDark);
  }

  ctx.restore();
  return scale;
}

function fillFittedText(ctx, text, x, y, maxWidth, weight = 'bold', maxPx = 20, minPx = 11, family = 'sans-serif') {
  const str = String(text || '');
  let px = maxPx;
  ctx.font = `${weight} ${px}px ${family}`;
  while (px > minPx && ctx.measureText(str).width > maxWidth) {
    px -= 0.5;
    ctx.font = `${weight} ${px}px ${family}`;
  }
  ctx.fillText(str, x, y);
  return px;
}

/**
 * RENDERIZADOR 1: CARD OFICIAL DO TEMPO AGORA (Padrão Idêntico ao Card de Chuva, Sem Cortes)
 */
export function renderSocialCanvasTempoAgora(canvas, ctx, width, height, isStory, isDark) {
  // Fundo e Moldura Externa (100% idênticos ao Card de Chuva)
  if (isDark) {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#020b18');
    bgGrad.addColorStop(0.4, '#06172e');
    bgGrad.addColorStop(1, '#020813');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(0.3, '#f4f1ea');
    bgGrad.addColorStop(1, '#eae5dc');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  }

  // Extrai valores exatos em tempo real do DOM (sem emojis coloridos e sem cortes)
  const getTxt = (id, fallback = '') => {
    if (typeof document === 'undefined') return fallback;
    const el = document.getElementById(id);
    const raw = el ? el.textContent.trim().replace(/\s+/g, ' ') : fallback;
    return raw.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '').trim() || fallback;
  };

  const tempRaw = getTxt('sidebar-temp', '23°').replace(/°C?/g, '').trim();
  const sensRaw = getTxt('hero-sensacao', 'Sensação em Tempo Real: 23°C').replace(/^Sensação[^:]*:\s*/i, '').trim();
  const skyCond = getTxt('hero-sky-condition', 'Céu no Momento');
  const condTitle = getTxt('hero-condition', 'Muitas nuvens com pancadas de chuva isoladas');
  const condSub = getTxt('hero-subcondition', 'Monitoramento costeiro em tempo real');
  const chuvaVal = getTxt('hero-chip-chuva-val', '4,5 mm');
  const chuvaSub = getTxt('hero-chip-chuva-sub', 'Probabilidade: 31%');
  const ventoVal = getTxt('sidebar-wind', '15 km/h');
  const ventoSub = getTxt('hero-chip-vento-sub', 'Rajadas na orla marítima');
  const umidVal = getTxt('sidebar-hum', '65%');
  const umidSub = getTxt('hero-chip-umid-sub', 'Umidade relativa do ar');
  const marVal = getTxt('sidebar-sea', '0,9 a 0,9 m');
  const marSub = getTxt('hero-chip-mar-sub', 'Condição da orla marítima');
  const pressVal = getTxt('hero-chip-press-val', '1018 hPa');
  const pressSub = getTxt('hero-chip-press-sub', 'Estável ao nível do mar');
  const uvVal = getTxt('hero-chip-uv-val', '3 - Moderado');
  const uvSub = getTxt('hero-chip-uv-sub', 'Proteção solar recomendada');
  const solVal = getTxt('hero-chip-sol-val', '04:58 • 18:05');
  const solSub = getTxt('hero-chip-sol-sub', '13h 09m de luz solar');
  const luaVal = getTxt('hero-chip-lua-val', 'Lua Nova');
  const luaSub = getTxt('hero-chip-lua-sub', 'Fase lunar atual');

  const rows = [
    {
      name: `Temperatura & Céu (${skyCond})`,
      code: 'AGORA',
      desc: `${condTitle} • ${condSub}`,
      valMain: `${tempRaw}`,
      valUnit: '°C',
      subRight: `Sensação térmica: ${sensRaw}`
    },
    {
      name: 'Chuva Prevista (Horizonte 24h)',
      code: 'CHUVA',
      desc: `${chuvaSub} • Estimativa diária na rede municipal`,
      valMain: chuvaVal.replace(/\s*\(.*\)/, '').replace('mm', '').trim().replace('.', ','),
      valUnit: 'mm',
      subRight: chuvaVal.includes('(') ? chuvaVal.slice(chuvaVal.indexOf('(')).replace(/[()]/g, '') : 'Acumulado previsto hoje'
    },
    {
      name: 'Vento Sustentado & Rajadas na Orla',
      code: 'VENTO',
      desc: `${ventoSub} • Monitoramento anemométrico costeiro`,
      valMain: ventoVal.replace('km/h', '').trim(),
      valUnit: 'km/h',
      subRight: ventoSub
    },
    {
      name: 'Umidade Relativa do Ar',
      code: 'UMID',
      desc: `${umidSub} • Balanço higrométrico na sede municipal`,
      valMain: umidVal.replace(/\s*a\s*/i, ' a '),
      valUnit: '',
      subRight: 'Faixa higrométrica do dia'
    },
    {
      name: 'Agitação Marítima na Orla',
      code: 'ORLA',
      desc: `${marSub} • Altura significativa de ondas na costa`,
      valMain: marVal.replace('m', '').trim().replace(/\./g, ','),
      valUnit: 'm',
      subRight: marSub
    },
    {
      name: 'Pressão Atmosférica ao Nível do Mar',
      code: 'PNM',
      desc: `${pressSub} • Referência normal costeira: 1013 hPa`,
      valMain: pressVal.replace('hPa', '').trim(),
      valUnit: 'hPa',
      subRight: pressSub
    },
    {
      name: 'Radiação Solar & Índice UV',
      code: 'IUV',
      desc: `${uvSub} • Monitoramento de radiação ultravioleta`,
      valMain: `IUV ${uvVal.split('-')[0].trim()}`,
      valUnit: '',
      subRight: uvVal.includes('-') ? `Nível ${uvVal.split('-')[1].trim()}` : 'Incidência solar'
    },
    {
      name: 'Ciclo Solar & Fase da Lua',
      code: 'ASTRO',
      desc: `Nascer / Pôr do Sol: ${solVal} (${solSub})`,
      valMain: luaVal,
      valUnit: '',
      subRight: luaSub
    }
  ];

  const leftPad = 65;
  const rightPad = width - 65;
  const topPad = isStory ? 95 : 70;

  // Barra de Destaque Vertical (Idêntica à Chuva)
  ctx.fillStyle = '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, topPad + 4, 9, isStory ? 82 : 72, 4.5);
  ctx.fill();

  // Título Superior (Idêntico à Chuva)
  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? '900 36px sans-serif' : '900 28px sans-serif';
  ctx.fillText('CONDIÇÕES DO', leftPad + 24, topPad + (isStory ? 34 : 26));

  if (isDark) {
    const titleGrad = ctx.createLinearGradient(leftPad + 24, 0, leftPad + 420, 0);
    titleGrad.addColorStop(0, '#5eead4');
    titleGrad.addColorStop(1, '#00c2ff');
    ctx.fillStyle = titleGrad;
  } else {
    ctx.fillStyle = '#ea580c';
  }
  ctx.font = isStory ? '900 68px sans-serif' : '900 56px sans-serif';
  ctx.fillText('TEMPO AGORA', leftPad + 24, topPad + (isStory ? 94 : 78));

  const now = new Date();
  const dataFormatada = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  const horaFormatada = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const horizonLabel = 'TEMPO REAL';

  const subY = topPad + (isStory ? 148 : 122);
  ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
  ctx.font = '700 20px sans-serif';
  ctx.fillText('Monitoramento Oficial • Sede & Orla Marítima', leftPad, subY);

  ctx.textAlign = 'right';
  ctx.font = 'bold 20px monospace';
  if (isDark) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${dataFormatada} • ${horaFormatada} • ${horizonLabel}`, rightPad, subY);
  } else {
    const horizonSuffix = ` • ${horizonLabel}`;
    const suffixWidth = ctx.measureText(horizonSuffix).width;
    ctx.fillStyle = '#ea580c';
    ctx.fillText(horizonSuffix, rightPad, subY);
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`${dataFormatada} • ${horaFormatada}`, rightPad - suffixWidth, subY);
  }
  ctx.textAlign = 'left';

  ctx.strokeStyle = isDark ? 'rgba(0, 194, 255, 0.3)' : '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftPad, subY + 18);
  ctx.lineTo(rightPad, subY + 18);
  ctx.stroke();

  // Linhas Horizontais (Exatamente igual ao layout de Chuva e Vento, sem qualquer corte)
  const startY = subY + 36;
  const footerY = height - (isStory ? 65 : 48);
  const availableHeight = (footerY - 45) - startY;
  const count = rows.length;

  const rowGap = isStory ? Math.min(22, Math.floor(availableHeight / count * 0.18)) : Math.min(14, Math.floor(availableHeight / count * 0.18));
  const rowHeight = Math.min(isStory ? 130 : 94, Math.floor((availableHeight - (count - 1) * rowGap) / count));

  rows.forEach((item, idx) => {
    const rowY = startY + idx * (rowHeight + rowGap);

    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.8)' : '#ffffff';
    ctx.beginPath();
    ctx.roundRect(leftPad, rowY, width - 130, rowHeight, 14);
    ctx.fill();

    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.25)' : '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Título da Linha à esquerda (auto-ajustado para nunca cortar)
    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    const nameY = rowY + (isStory ? 42 : 32);
    fillFittedText(ctx, item.name, leftPad + 18, nameY, 620, 'bold', isStory ? 28 : 23, 15);

    // Badge Padrão Azul-Oceano + Subtítulo Completo (sem cortes)
    const badgeY = rowY + (isStory ? 76 : 56);
    const badgeText = item.code;
    ctx.font = 'bold 13px monospace';
    const badgeWidth = ctx.measureText(badgeText).width + 12;

    ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe';
    ctx.beginPath();
    ctx.roundRect(leftPad + 18, badgeY - 14, badgeWidth, 20, 6);
    ctx.fill();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#38bdf8' : '#0369a1';
    ctx.fillText(badgeText, leftPad + 24, badgeY);

    ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
    const descX = leftPad + 18 + badgeWidth + 10;
    const maxDescW = (rightPad - 245) - descX;
    fillFittedText(ctx, item.desc, descX, badgeY, maxDescW, '600', isStory ? 16 : 15, 11.5);

    // Valor Principal à direita (Idêntico ao padrão de Chuva)
    ctx.textAlign = 'right';
    ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';

    if (item.valUnit) {
      ctx.font = 'bold 24px sans-serif';
      const unitW = ctx.measureText(item.valUnit).width;
      ctx.fillText(item.valUnit, rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.font = '900 40px sans-serif';
      ctx.fillText(item.valMain, rightPad - 24 - unitW, rowY + (isStory ? 44 : 34));
    } else {
      ctx.font = '900 34px sans-serif';
      ctx.fillText(item.valMain, rightPad - 18, rowY + (isStory ? 44 : 34));
    }

    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
    ctx.font = 'bold 14px sans-serif';
    ctx.fillText(item.subRight, rightPad - 18, rowY + (isStory ? 72 : 54));
    ctx.textAlign = 'left';
  });

  // Rodapé Oficial (Idêntico ao de Chuva)
  ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, footerY - (isStory ? 40 : 30), width - 130, 3, 1.5);
  ctx.fill();

  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? 'bold 26px sans-serif' : 'bold 22px sans-serif';
  ctx.fillText('@tempoemriodasostras', leftPad, footerY);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = isStory ? '500 19px sans-serif' : '500 16px sans-serif';
  ctx.fillText('Fontes: Estações em tempo real dos bairros • Rio das Ostras - RJ', leftPad, footerY + (isStory ? 26 : 22));

  const previewImg = document.getElementById('social-preview-image');
  if (previewImg) {
    previewImg.src = canvas.toDataURL('image/png');
  }
}

/**
 * RENDERIZADOR 2: CARD OFICIAL DE CHUVA
 */
export function renderSocialCanvasChuva(canvas, ctx, width, height, isStory, isDark) {
  // Fundo
  if (isDark) {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#020b18');
    bgGrad.addColorStop(0.4, '#06172e');
    bgGrad.addColorStop(1, '#020813');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(0.3, '#f4f1ea');
    bgGrad.addColorStop(1, '#eae5dc');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  }

  let stations = (socialState.stationsData && socialState.stationsData.length > 0)
    ? [...socialState.stationsData]
    : (window.state?.acumuladosDataset?.estacoes ? [...window.state.acumuladosDataset.estacoes] : []);

  if (socialState.filterMode === 'active') {
    stations = stations.filter(s => s.online !== false);
  }

  if (socialState.selectedStationCodes.size > 0) {
    stations = stations.filter(s => socialState.selectedStationCodes.has(s.codigo));
  }

  if (socialState.stationFilterText) {
    const query = socialState.stationFilterText;
    stations = stations.filter(s => 
      (s.nome && s.nome.toLowerCase().includes(query)) ||
      (s.bairro && s.bairro.toLowerCase().includes(query)) ||
      (s.codigo && s.codigo.toLowerCase().includes(query))
    );
  }

  const currentHours = socialState.isHoje ? 24.0 : (socialState.horizonHours || 24.0);

  const displayStations = stations.map(s => {
    const rain = getStationRainForSocial(s, socialState.horizon, currentHours);
    return {
      ...s,
      displayRain: rain
    };
  });

  // Ordenação: maiores acumulados primeiro (Jundiá fica por último se fluviométrica)
  displayStations.sort((a, b) => {
    const aIsRiver = a.categoria === 'inea';
    const bIsRiver = b.categoria === 'inea';
    if (aIsRiver && !bIsRiver) return 1;
    if (!aIsRiver && bIsRiver) return -1;
    const valA = a.displayRain === null || a.displayRain === undefined ? -1 : a.displayRain;
    const valB = b.displayRain === null || b.displayRain === undefined ? -1 : b.displayRain;
    return valB - valA;
  });

  const leftPad = 65;
  const rightPad = width - 65;
  const topPad = isStory ? 95 : 70;

  // Barra de Destaque Vertical
  ctx.fillStyle = '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, topPad + 4, 9, isStory ? 82 : 72, 4.5);
  ctx.fill();

  // Título Superior
  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? '900 36px sans-serif' : '900 28px sans-serif';
  ctx.fillText('ACUMULADOS DE', leftPad + 24, topPad + (isStory ? 34 : 26));

  if (isDark) {
    const titleGrad = ctx.createLinearGradient(leftPad + 24, 0, leftPad + 300, 0);
    titleGrad.addColorStop(0, '#5eead4');
    titleGrad.addColorStop(1, '#00c2ff');
    ctx.fillStyle = titleGrad;
  } else {
    ctx.fillStyle = '#ea580c';
  }
  ctx.font = isStory ? '900 68px sans-serif' : '900 56px sans-serif';
  ctx.fillText('CHUVA', leftPad + 24, topPad + (isStory ? 94 : 78));

  const brtNow = getBrtDateTimeBoundsSocial();
  const nowParts = brtNow.nowLocal.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
  const dataFormatada = nowParts ? `${nowParts[3]}/${nowParts[2]}/${nowParts[1]}` : '';
  const horaFormatada = nowParts ? nowParts[4] : '';
  const customRangeShort = socialState.isCustomPeriod
    ? formatShortBrtRangeSocial(socialState.customStartLocal, socialState.customEndLocal)
    : '';
  const horizonLabel = socialState.isCustomPeriod
    ? customRangeShort
    : socialState.isHoje
      ? 'HOJE (DESDE 00H)'
      : (Number.isInteger(currentHours) ? `${currentHours} HORAS` : `${currentHours.toFixed(1)} HORAS`);

  const subY = topPad + (isStory ? 148 : 122);
  ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
  ctx.font = socialState.isCustomPeriod ? '700 18px sans-serif' : '700 20px sans-serif';
  const subText = socialState.filterMode === 'active' ? 'Estações Ativas da Rede Municipal' : 'Rede Municipal & Entorno • Telemetria Oficial';
  const leftWidth = ctx.measureText(subText).width;
  ctx.fillText(subText, leftPad, subY);

  ctx.textAlign = 'right';
  if (socialState.isCustomPeriod) {
    const maxRightW = (rightPad - leftPad) - leftWidth - 20;
    const prefix = 'PERÍODO • ';
    const fullRight = `${prefix}${customRangeShort}`;
    let monoPx = 19;
    ctx.font = `bold ${monoPx}px monospace`;
    while (ctx.measureText(fullRight).width > maxRightW && monoPx > 14) {
      monoPx -= 1;
      ctx.font = `bold ${monoPx}px monospace`;
    }
    if (isDark) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(fullRight, rightPad, subY);
    } else {
      const rangeW = ctx.measureText(customRangeShort).width;
      ctx.fillStyle = '#ea580c';
      ctx.fillText(customRangeShort, rightPad, subY);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(prefix, rightPad - rangeW, subY);
    }
  } else {
    ctx.font = 'bold 20px monospace';
    if (isDark) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillText(`${dataFormatada} • ${horaFormatada} • ${horizonLabel}`, rightPad, subY);
    } else {
      const horizonSuffix = ` • ${horizonLabel}`;
      const suffixWidth = ctx.measureText(horizonSuffix).width;
      ctx.fillStyle = '#ea580c';
      ctx.fillText(horizonSuffix, rightPad, subY);
      ctx.fillStyle = '#0f172a';
      ctx.fillText(`${dataFormatada} • ${horaFormatada}`, rightPad - suffixWidth, subY);
    }
  }
  ctx.textAlign = 'left';

  ctx.strokeStyle = isDark ? 'rgba(0, 194, 255, 0.3)' : '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftPad, subY + 18);
  ctx.lineTo(rightPad, subY + 18);
  ctx.stroke();

  // Linhas das estações
  const startY = subY + 36;
  const footerY = height - (isStory ? 65 : 48);
  const availableHeight = (footerY - 45) - startY;
  const count = displayStations.length || 1;

  const rowGap = isStory ? Math.min(22, Math.floor(availableHeight / count * 0.18)) : Math.min(14, Math.floor(availableHeight / count * 0.18));
  const rowHeight = Math.min(isStory ? 120 : 88, Math.floor((availableHeight - (count - 1) * rowGap) / count));

  displayStations.forEach((st, idx) => {
    const rowY = startY + idx * (rowHeight + rowGap);
    const isJundia = st.categoria === 'inea';
    const isOffline = st.online === false;

    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.8)' : '#ffffff';
    ctx.beginPath();
    ctx.roundRect(leftPad, rowY, width - 130, rowHeight, 14);
    ctx.fill();

    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.25)' : '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    ctx.font = isStory ? 'bold 30px sans-serif' : 'bold 24px sans-serif';
    const nameY = rowY + (isStory ? 42 : 32);
    ctx.fillText(st.nome_curto || st.nome, leftPad + 18, nameY);

    const badgeY = rowY + (isStory ? 74 : 54);
    const badgeText = st.codigo || '';
    ctx.font = 'bold 13px monospace';
    const badgeWidth = ctx.measureText(badgeText).width + 12;

    ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe';
    ctx.beginPath();
    ctx.roundRect(leftPad + 18, badgeY - 14, badgeWidth, 20, 6);
    ctx.fill();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#38bdf8' : '#0369a1';
    ctx.fillText(badgeText, leftPad + 24, badgeY);

    ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
    ctx.font = '600 15px sans-serif';
    ctx.fillText(st.bairro ? `  ${st.bairro}` : '', leftPad + 18 + badgeWidth + 4, badgeY);

    ctx.textAlign = 'right';
    if (isOffline) {
      ctx.fillStyle = '#ef4444';
      ctx.font = '900 24px sans-serif';
      ctx.fillText('OFFLINE', rightPad - 18, rowY + (isStory ? 42 : 32));

      ctx.fillStyle = '#dc2626';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('Sem sinal recente', rightPad - 18, rowY + (isStory ? 70 : 52));
    } else if (isJundia) {
      const rawRiver = st.rio_nivel ?? st.nivel_rio ?? st.nivel_m ?? window.state?.acumuladosDataset?.estacao_rio_jundia?.nivel_rio ?? window.state?.acumuladosDataset?.resumo?.rio_jundia_cota;
      const numMatch = rawRiver !== undefined && rawRiver !== null ? String(rawRiver).match(/(\d+(?:[.,]\d+)?)/) : null;
      const riverLevel = numMatch ? Number(numMatch[1].replace(',', '.')).toFixed(2).replace('.', ',') : '--';
      const rawStatus = st.status_rio || window.state?.acumuladosDataset?.estacao_rio_jundia?.status_rio || window.state?.acumuladosDataset?.resumo?.rio_jundia_status || 'Vigilância';
      const riverSub = (socialState.isCustomPeriod && st.displayRain !== null && st.displayRain !== undefined)
        ? `NÍVEL DO RIO • ${rawStatus} · Chuva ${formatDec1(st.displayRain)} mm`
        : `NÍVEL DO RIO • ${rawStatus}`;

      ctx.fillStyle = '#0284c7';
      ctx.font = '900 42px sans-serif';
      ctx.fillText(riverLevel, rightPad - 55, rowY + (isStory ? 44 : 34));

      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('m', rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.fillStyle = '#0284c7';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(riverSub, rightPad - 18, rowY + (isStory ? 70 : 52));
    } else if (st.displayRain === null || st.displayRain === undefined) {
      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
      ctx.font = '900 34px sans-serif';
      ctx.fillText('--', rightPad - 72, rowY + (isStory ? 44 : 34));

      ctx.font = 'bold 22px sans-serif';
      ctx.fillText('mm', rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('Sem registro no período', rightPad - 18, rowY + (isStory ? 70 : 52));
    } else {
      const rainStr = formatDec1(st.displayRain);

      ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
      ctx.font = '900 42px sans-serif';
      ctx.fillText(rainStr, rightPad - 72, rowY + (isStory ? 44 : 34));

      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('mm', rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
      ctx.font = 'bold 14px sans-serif';
      const labelText = socialState.isCustomPeriod
        ? `Período ${customRangeShort}`
        : socialState.isHoje
          ? 'Acumulado HOJE'
          : `Acumulado ${currentHours} HORAS`;
      ctx.fillText(labelText, rightPad - 18, rowY + (isStory ? 70 : 52));
    }
    ctx.textAlign = 'left';
  });

  // Rodapé Oficial
  ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, footerY - (isStory ? 40 : 30), width - 130, 3, 1.5);
  ctx.fill();

  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? 'bold 26px sans-serif' : 'bold 22px sans-serif';
  ctx.fillText('@tempoemriodasostras', leftPad, footerY);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = isStory ? '500 19px sans-serif' : '500 16px sans-serif';
  ctx.fillText('Fontes: Estações em tempo real dos bairros • Rio das Ostras - RJ', leftPad, footerY + (isStory ? 26 : 22));

  if (socialState.isCustomPeriod && dataFormatada) {
    ctx.textAlign = 'right';
    ctx.font = isStory ? '600 17px monospace' : '600 15px monospace';
    ctx.fillText(`Atualizado: ${dataFormatada} ${horaFormatada}`, rightPad, footerY);
    ctx.textAlign = 'left';
  }

  const previewImg = document.getElementById('social-preview-image');
  if (previewImg) {
    previewImg.src = canvas.toDataURL('image/png');
  }
}

/**
 * RENDERIZADOR 3: CARD OFICIAL DE MAIORES VENTOS E RAJADAS
 */
export function renderSocialCanvasVento(canvas, ctx, width, height, isStory, isDark) {
  // Fundo
  if (isDark) {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#020b18');
    bgGrad.addColorStop(0.4, '#06172e');
    bgGrad.addColorStop(1, '#020813');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(0.3, '#f4f1ea');
    bgGrad.addColorStop(1, '#eae5dc');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  }

  let rawStations = (socialState.stationsData && socialState.stationsData.length > 0)
    ? [...socialState.stationsData]
    : (window.state?.acumuladosDataset?.estacoes ? [...window.state.acumuladosDataset.estacoes] : []);

  const parsed = rawStations.map(st => {
    const hasAnemometer = Boolean(
      st.categoria === 'meteorologica' ||
      st.tipo === 'meteorologica' ||
      (st.codigo && (st.codigo.startsWith('IR') || st.codigo.startsWith('IC')))
    );

    let gust = 0.0;
    let sust = 0.0;
    let timeStr = '';

    if (socialState.windMetric === 'agora') {
      sust = round1(st.vento_atual, 0.0);
      gust = round1(st.rajada_atual ?? st.vento_atual, sust);
    } else {
      gust = round1(st.rajada_maxima_hoje ?? st.rajada_atual ?? st.vento_atual, 0.0);
      sust = round1(st.vento_atual, 0.0);
      timeStr = st.hora_rajada_maxima_hoje ? String(st.hora_rajada_maxima_hoje).slice(0, 5) : '';
    }

    return {
      ...st,
      hasAnemometer,
      isRiverOnly: st.categoria === 'inea',
      gust: Math.max(gust, sust),
      sust,
      time: timeStr,
      dir: st.vento_direcao || st.direcao_vento || '',
      deg: st.vento_graus
    };
  });

  let displayStations = parsed;
  if (socialState.filterMode === 'active') {
    displayStations = parsed.filter(s => s.online !== false && s.hasAnemometer);
  }

  if (socialState.selectedStationCodes.size > 0) {
    displayStations = displayStations.filter(s => socialState.selectedStationCodes.has(s.codigo));
  }

  // Ordenação decrescente pela maior rajada
  displayStations.sort((a, b) => {
    if (a.online === false && b.online !== false) return 1;
    if (a.online !== false && b.online === false) return -1;
    if (!a.hasAnemometer && b.hasAnemometer) return 1;
    if (a.hasAnemometer && !b.hasAnemometer) return -1;
    return (b.gust || 0) - (a.gust || 0);
  });

  const leftPad = 65;
  const rightPad = width - 65;
  const topPad = isStory ? 95 : 70;

  // Barra de Destaque Vertical
  ctx.fillStyle = '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, topPad + 4, 9, isStory ? 82 : 72, 4.5);
  ctx.fill();

  // Título Superior
  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? '900 36px sans-serif' : '900 28px sans-serif';
  ctx.fillText('MAIORES VENTOS E', leftPad + 24, topPad + (isStory ? 34 : 26));

  if (isDark) {
    const titleGrad = ctx.createLinearGradient(leftPad + 24, 0, leftPad + 360, 0);
    titleGrad.addColorStop(0, '#5eead4');
    titleGrad.addColorStop(1, '#00c2ff');
    ctx.fillStyle = titleGrad;
  } else {
    ctx.fillStyle = '#ea580c';
  }
  ctx.font = isStory ? '900 68px sans-serif' : '900 56px sans-serif';
  ctx.fillText('RAJADAS', leftPad + 24, topPad + (isStory ? 94 : 78));

  const now = new Date();
  const dataFormatada = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  const horaFormatada = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  
  let metricLabel = 'MÁXIMAS DE HOJE';
  if (socialState.windMetric === '24h') metricLabel = 'ÚLTIMAS 24 HORAS';
  else if (socialState.windMetric === 'agora') metricLabel = 'TEMPO REAL (AGORA)';

  const subY = topPad + (isStory ? 148 : 122);
  ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
  ctx.font = '700 20px sans-serif';
  const subText = socialState.filterMode === 'active' ? 'Estações Ativas da Rede Municipal' : 'Rede Municipal & Entorno • Telemetria Oficial';
  ctx.fillText(subText, leftPad, subY);

  ctx.textAlign = 'right';
  ctx.font = 'bold 20px monospace';
  if (isDark) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${dataFormatada} • ${horaFormatada} • ${metricLabel}`, rightPad, subY);
  } else {
    const horizonSuffix = ` • ${metricLabel}`;
    const suffixWidth = ctx.measureText(horizonSuffix).width;
    ctx.fillStyle = '#ea580c';
    ctx.fillText(horizonSuffix, rightPad, subY);
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`${dataFormatada} • ${horaFormatada}`, rightPad - suffixWidth, subY);
  }
  ctx.textAlign = 'left';

  ctx.strokeStyle = isDark ? 'rgba(0, 194, 255, 0.3)' : '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftPad, subY + 18);
  ctx.lineTo(rightPad, subY + 18);
  ctx.stroke();

  // Linhas das estações (Idêntico ao layout de Chuva)
  const startY = subY + 36;
  const footerY = height - (isStory ? 65 : 48);
  const availableHeight = (footerY - 45) - startY;
  const count = displayStations.length || 1;

  const rowGap = isStory ? Math.min(26, Math.floor(availableHeight / count * 0.2)) : Math.min(18, Math.floor(availableHeight / count * 0.2));
  const rowHeight = Math.min(isStory ? 135 : 98, Math.floor((availableHeight - (count - 1) * rowGap) / count));

  displayStations.forEach((st, idx) => {
    const rowY = startY + idx * (rowHeight + rowGap);
    const isOffline = st.online === false;

    // Fundo do Cartão da Estação (Idêntico ao de Chuva)
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.8)' : '#ffffff';
    ctx.beginPath();
    ctx.roundRect(leftPad, rowY, width - 130, rowHeight, 14);
    ctx.fill();

    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.25)' : '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Nome da Estação (Idêntico ao de Chuva)
    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    ctx.font = isStory ? 'bold 30px sans-serif' : 'bold 24px sans-serif';
    const nameY = rowY + (isStory ? 42 : 32);
    ctx.fillText(st.nome_curto || st.nome, leftPad + 18, nameY);

    // Sublinha: Badge de Código + Bairro + Direção
    const badgeY = rowY + (isStory ? 74 : 54);
    const badgeText = st.codigo || '';
    ctx.font = 'bold 13px monospace';
    const badgeWidth = ctx.measureText(badgeText).width + 12;

    ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe';
    ctx.beginPath();
    ctx.roundRect(leftPad + 18, badgeY - 14, badgeWidth, 20, 6);
    ctx.fill();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#38bdf8' : '#0369a1';
    ctx.fillText(badgeText, leftPad + 24, badgeY);

    ctx.fillStyle = isDark ? '#94a3b8' : '#475569';
    ctx.font = '600 15px sans-serif';
    const locText = st.bairro ? `  ${st.bairro}` : '';
    const dirText = (st.online && st.hasAnemometer && st.dir) ? ` • Vento: ${st.dir} (${st.deg ?? 0}°)` : '';
    ctx.fillText(`${locText}${dirText}`, leftPad + 18 + badgeWidth + 4, badgeY);

    // Lado Direito: Valores de Vento no mesmo padrão da Chuva
    ctx.textAlign = 'right';
    if (isOffline) {
      ctx.fillStyle = '#ef4444';
      ctx.font = '900 24px sans-serif';
      ctx.fillText('OFFLINE', rightPad - 18, rowY + (isStory ? 42 : 32));

      ctx.fillStyle = '#dc2626';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText('Sem sinal recente', rightPad - 18, rowY + (isStory ? 70 : 52));
    } else if (!st.hasAnemometer) {
      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
      ctx.font = 'bold 18px sans-serif';
      ctx.fillText(st.isRiverOnly ? 'NÍVEL DO RIO' : 'SEM ANEMÔMETRO', rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.font = '500 14px sans-serif';
      ctx.fillText(st.isRiverOnly ? 'Estação Fluviométrica' : 'Apenas Pluviômetro', rightPad - 18, rowY + (isStory ? 72 : 54));
    } else {
      const gustStr = formatDec1(st.gust);
      const sustStr = formatDec1(st.sust);

      ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
      ctx.font = '900 42px sans-serif';
      ctx.fillText(gustStr, rightPad - 82, rowY + (isStory ? 44 : 34));

      ctx.font = 'bold 24px sans-serif';
      ctx.fillText('km/h', rightPad - 18, rowY + (isStory ? 44 : 34));

      ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
      ctx.font = 'bold 14px sans-serif';
      const timeStr = st.time ? ` às ${st.time}` : '';
      ctx.fillText(`Rajada máx • Vento ${sustStr} km/h${timeStr}`, rightPad - 18, rowY + (isStory ? 68 : 52));
    }
    ctx.textAlign = 'left';
  });

  // Rodapé Oficial
  ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, footerY - (isStory ? 40 : 30), width - 130, 3, 1.5);
  ctx.fill();

  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? 'bold 26px sans-serif' : 'bold 22px sans-serif';
  ctx.fillText('@tempoemriodasostras', leftPad, footerY);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = isStory ? '500 19px sans-serif' : '500 16px sans-serif';
  ctx.fillText('Fontes: Estações em tempo real dos bairros • Rio das Ostras - RJ', leftPad, footerY + (isStory ? 26 : 22));

  const previewImg = document.getElementById('social-preview-image');
  if (previewImg) {
    previewImg.src = canvas.toDataURL('image/png');
  }
}

/**
 * RENDERIZADOR 4: CARD OFICIAL DO PANORAMA SEMANAL (7 DIAS)
 * Segue estritamente o mesmo padrão visual e paleta do Card de Chuva e Vento,
 * exibindo 100% das informações (Condição do Céu, Temperatura, Chuva, Probabilidade,
 * Vento, Rajadas em km/h, Sistema Atuante e Evento Extremo/Risco) SEM NENHUM CORTE.
 */
export function renderSocialCanvasSemanal(canvas, ctx, width, height, isStory, isDark) {
  // 1. Fundo e Moldura Externa (100% idênticos ao Card de Chuva)
  if (isDark) {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#020b18');
    bgGrad.addColorStop(0.4, '#06172e');
    bgGrad.addColorStop(1, '#020813');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  } else {
    const bgGrad = ctx.createLinearGradient(0, 0, width, height);
    bgGrad.addColorStop(0, '#f8fafc');
    bgGrad.addColorStop(0.3, '#f4f1ea');
    bgGrad.addColorStop(1, '#eae5dc');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 4;
    ctx.strokeRect(12, 12, width - 24, height - 24);
  }

  // 2. Obtém dados semanais
  let weekly = null;
  if (typeof window !== 'undefined') {
    if (window.getWeeklyForecastCached) weekly = window.getWeeklyForecastCached();
    if (!weekly && window.resolveWeeklyForecast7Days && window.state) {
      weekly = window.resolveWeeklyForecast7Days(window.state.weatherData, window.state.boletimMetadata);
    }
  }

  if (!weekly || !weekly.days || weekly.days.length === 0) {
    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    ctx.font = 'bold 28px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Dados do Panorama Semanal em processamento...', width / 2, height / 2);
    ctx.textAlign = 'left';
    const pImg = document.getElementById('social-preview-image');
    if (pImg) pImg.src = canvas.toDataURL('image/png');
    return;
  }

  const { periodLabel, totalRainMm, days } = weekly;

  const leftPad = 65;
  const rightPad = width - 65;
  const topPad = isStory ? 90 : 62;

  // Barra de Destaque Vertical (Idêntica à Chuva)
  ctx.fillStyle = '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, topPad + 4, 9, isStory ? 82 : 70, 4.5);
  ctx.fill();

  // Título Superior (Idêntico à Chuva)
  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? '900 36px sans-serif' : '900 27px sans-serif';
  ctx.fillText('PANORAMA SEMANAL', leftPad + 24, topPad + (isStory ? 34 : 25));

  if (isDark) {
    const titleGrad = ctx.createLinearGradient(leftPad + 24, 0, leftPad + 360, 0);
    titleGrad.addColorStop(0, '#5eead4');
    titleGrad.addColorStop(1, '#00c2ff');
    ctx.fillStyle = titleGrad;
  } else {
    ctx.fillStyle = '#ea580c';
  }
  ctx.font = isStory ? '900 68px sans-serif' : '900 54px sans-serif';
  ctx.fillText('7 DIAS', leftPad + 24, topPad + (isStory ? 94 : 74));

  const subY = topPad + (isStory ? 142 : 114);
  ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
  fillFittedText(ctx, 'Chuva, Ventos, Sistemas e Alertas', leftPad, subY, 410, '700', 18.5, 14);

  const totalRainStr = formatDec1(totalRainMm);
  ctx.textAlign = 'right';
  ctx.font = 'bold 17.5px monospace';
  if (isDark) {
    ctx.fillStyle = '#38bdf8';
    ctx.fillText(`${periodLabel} • ACUMULADO: ${totalRainStr} MM`, rightPad, subY);
  } else {
    const horizonSuffix = ` • ACUMULADO: ${totalRainStr} MM`;
    const suffixWidth = ctx.measureText(horizonSuffix).width;
    ctx.fillStyle = '#ea580c';
    ctx.fillText(horizonSuffix, rightPad, subY);
    ctx.fillStyle = '#0f172a';
    ctx.fillText(`${periodLabel}`, rightPad - suffixWidth, subY);
  }
  ctx.textAlign = 'left';

  ctx.strokeStyle = isDark ? 'rgba(0, 194, 255, 0.3)' : '#cbd5e1';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(leftPad, subY + 16);
  ctx.lineTo(rightPad, subY + 16);
  ctx.stroke();

  // As 7 Linhas Diárias Completas (3 faixas internas em cada cartão para exibir 100% dos textos sem cortes)
  const startY = subY + 30;
  const footerY = height - (isStory ? 65 : 46);
  const availableHeight = (footerY - 42) - startY;
  const displayDays = days.slice(0, 7);
  const count = displayDays.length || 1;

  const rowGap = isStory ? Math.min(20, Math.floor(availableHeight / count * 0.14)) : Math.min(11, Math.floor(availableHeight / count * 0.12));
  const rowHeight = Math.min(isStory ? 165 : 118, Math.floor((availableHeight - (count - 1) * rowGap) / count));

  displayDays.forEach((d, idx) => {
    const rowY = startY + idx * (rowHeight + rowGap);

    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.8)' : '#ffffff';
    ctx.beginPath();
    ctx.roundRect(leftPad, rowY, width - 130, rowHeight, 14);
    ctx.fill();

    ctx.strokeStyle = isDark ? 'rgba(56, 189, 248, 0.25)' : '#cbd5e1';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const yLine1 = rowY + Math.round(rowHeight * 0.29);
    const yLine2 = rowY + Math.round(rowHeight * 0.59);
    const yLine3 = rowY + Math.round(rowHeight * 0.85);

    // -------------------------------------------------------------------------
    // LADO ESQUERDO (3 Linhas Completas Sem Nenhum Corte)
    // -------------------------------------------------------------------------
    // Linha 1 Esquerda: Dia da Semana (Data) + Temperatura Máx/Mín + Condição do Céu Completa
    ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
    const todaySuffix = d.isToday ? ' (HOJE)' : '';
    const line1LeftText = `${d.dayOfWeek} (${d.dateFormatted})${todaySuffix}  •  ${d.tempMax}° / ${d.tempMin}°C  •  ${d.weatherLabel}`;
    fillFittedText(ctx, line1LeftText, leftPad + 18, yLine1, 650, 'bold', isStory ? 23 : 19.5, 13.5);

    // Linha 2 Esquerda: Badge Azul-Oceano [SISTEMA] + Nome Completo do Sistema Atuante
    const sysBadgeText = 'SISTEMA';
    ctx.font = 'bold 12px monospace';
    const sysBadgeW = ctx.measureText(sysBadgeText).width + 12;

    ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe';
    ctx.beginPath();
    ctx.roundRect(leftPad + 18, yLine2 - 14, sysBadgeW, 19, 5);
    ctx.fill();
    ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isDark ? '#38bdf8' : '#0369a1';
    ctx.fillText(sysBadgeText, leftPad + 24, yLine2);

    ctx.fillStyle = isDark ? '#cbd5e1' : '#334155';
    const sysX = leftPad + 18 + sysBadgeW + 8;
    fillFittedText(ctx, d.sistemaAtuante, sysX, yLine2, 650 - sysBadgeW - 8, '700', isStory ? 16 : 14.5, 11.5);

    // Linha 3 Esquerda: Badge [CONDIÇÃO / ALERTA] + Texto Completo do Evento / Condição Operacional
    const isHighRisk = d.riskLevel === 'alert' || d.riskLevel === 'warning';
    const riskBadgeText = d.riskBadge || 'NORMALIDADE OPERACIONAL';
    ctx.font = 'bold 11.5px monospace';
    const riskBadgeW = ctx.measureText(riskBadgeText).width + 12;

    ctx.fillStyle = isHighRisk
      ? (isDark ? 'rgba(234, 88, 12, 0.2)' : '#ffebe4')
      : (isDark ? 'rgba(56, 189, 248, 0.12)' : '#f1f5f9');
    ctx.beginPath();
    ctx.roundRect(leftPad + 18, yLine3 - 13, riskBadgeW, 18, 5);
    ctx.fill();
    ctx.strokeStyle = isHighRisk ? '#ea580c' : (isDark ? '#38bdf8' : '#94a3b8');
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = isHighRisk ? (isDark ? '#fdba74' : '#c2410c') : (isDark ? '#38bdf8' : '#475569');
    ctx.fillText(riskBadgeText, leftPad + 24, yLine3);

    ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
    const evtX = leftPad + 18 + riskBadgeW + 8;
    const cleanEvt = (d.eventoExtremo || '').replace(/^(ALERTA|ATENÇÃO|NORMALIDADE):\s*/i, '');
    fillFittedText(ctx, cleanEvt, evtX, yLine3, 625 - riskBadgeW - 8, '600', isStory ? 14 : 13, 10.5);

    // -------------------------------------------------------------------------
    // LADO DIREITO (Chuva em mm + Probabilidade % + Vento e Rajada em km/h)
    // -------------------------------------------------------------------------
    ctx.textAlign = 'right';
    const rainStr = formatDec1(d.rainMm);

    // Linha 1 Direita: Volume de Chuva em destaque
    ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
    ctx.font = isStory ? '900 38px sans-serif' : '900 33px sans-serif';
    ctx.fillText(rainStr, rightPad - 68, yLine1 + 3);

    ctx.font = isStory ? 'bold 22px sans-serif' : 'bold 20px sans-serif';
    ctx.fillText('mm', rightPad - 18, yLine1 + 3);

    // Linha 2 Direita: Probabilidade de Chuva e Classificação
    ctx.fillStyle = isDark ? '#38bdf8' : '#0284c7';
    ctx.font = isStory ? 'bold 15px sans-serif' : 'bold 13.5px sans-serif';
    ctx.fillText(`Probabilidade de chuva: ${d.rainProb}%`, rightPad - 18, yLine2);

    // Linha 3 Direita: Vento Médio + Direção + Rajada Máxima com km/h completo
    ctx.fillStyle = isDark ? '#cbd5e1' : '#475569';
    ctx.font = isStory ? 'bold 14.5px sans-serif' : 'bold 13px sans-serif';
    ctx.fillText(`Vento ${d.windSpeed} km/h (${d.windDirCardinal}) • Rajada ${d.windGust} km/h`, rightPad - 18, yLine3);

    ctx.textAlign = 'left';
  });

  // Rodapé Oficial (Idêntico ao de Chuva)
  ctx.fillStyle = isDark ? '#38bdf8' : '#ea580c';
  ctx.beginPath();
  ctx.roundRect(leftPad, footerY - (isStory ? 40 : 28), width - 130, 3, 1.5);
  ctx.fill();

  ctx.fillStyle = isDark ? '#ffffff' : '#0f172a';
  ctx.font = isStory ? 'bold 26px sans-serif' : 'bold 22px sans-serif';
  ctx.fillText('@tempoemriodasostras', leftPad, footerY);

  ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
  ctx.font = isStory ? '500 19px sans-serif' : '500 16px sans-serif';
  ctx.fillText('Fontes: Modelagem ECMWF/GFS & Rede Municipal • Rio das Ostras - RJ', leftPad, footerY + (isStory ? 26 : 22));

  const previewImg = document.getElementById('social-preview-image');
  if (previewImg) {
    previewImg.src = canvas.toDataURL('image/png');
  }
}

export async function downloadSocialCurrentFormat() {
  await downloadSocialFormat(socialState.format || 'post');
}

export async function downloadSocialFormat(format) {
  if (format && (format === 'post' || format === 'story')) {
    socialState.format = format;
    updateFormatButtons(format);
  }

  await waitSocialAssetsReady();
  renderSocialCanvas(3);
  await new Promise(resolve => setTimeout(resolve, 60));

  const canvas = document.getElementById('social-export-canvas');
  if (!canvas) return;

  const fmtName = socialState.format === 'story' ? 'stories' : 'post';
  let fileName = '';
  let shareTitle = '';
  let shareText = '';

  if (socialState.activeTab === 'tempo') {
    fileName = `tempo_agora_${fmtName}_riodasostras.png`;
    shareTitle = 'Tempo Agora - Rio das Ostras, RJ';
    const tempText = (document.getElementById('sidebar-temp')?.textContent || '').trim();
    const condText = (document.getElementById('hero-condition')?.textContent || '').trim();
    shareText = `Condições completas do tempo agora em Rio das Ostras (${tempText} C, ${condText}). Canal Oficial @tempoemriodasostras`;
  } else if (socialState.activeTab === 'vento') {
    fileName = `maiores_ventos_rajadas_${socialState.windMetric}_${fmtName}_riodasostras.png`;
    shareTitle = 'Maiores Ventos e Rajadas - Rio das Ostras';
    shareText = `Maiores ventos e rajadas registrados pela rede municipal de Rio das Ostras (${socialState.windMetric.toUpperCase()}).`;
  } else if (socialState.activeTab === 'semanal') {
    fileName = `panorama_semanal_7dias_${fmtName}_riodasostras.png`;
    shareTitle = 'Panorama Semanal (7 Dias) - Rio das Ostras, RJ';
    shareText = 'Panorama Meteorológico Semanal (7 Dias) de Rio das Ostras: vento, rajadas, chuva e sistemas atuantes. Canal Oficial @tempoemriodasostras';
  } else if (socialState.isCustomPeriod) {
    const rangeTag = `${socialState.customStartLocal || 'ini'}_${socialState.customEndLocal || 'fim'}`.replace(/[^0-9A-Za-z_-]+/g, '');
    const rangeText = formatShortBrtRangeSocial(socialState.customStartLocal, socialState.customEndLocal);
    fileName = `acumulados_chuva_periodo_${rangeTag}_${fmtName}_riodasostras.png`;
    shareTitle = 'Acumulados de Chuva - Rio das Ostras';
    shareText = `Acumulados de Chuva da rede municipal de Rio das Ostras (${rangeText} BRT).`;
  } else {
    const horizonName = socialState.isHoje ? 'hoje' : (socialState.horizon || '24h');
    fileName = `acumulados_chuva_${horizonName}_${fmtName}_riodasostras.png`;
    shareTitle = 'Acumulados de Chuva - Rio das Ostras';
    shareText = `Acumulados de Chuva da rede municipal de Rio das Ostras (${horizonName.toUpperCase()}).`;
  }

  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) || (window.innerWidth < 1024 && navigator.maxTouchPoints > 0);

  const exportPngBlob = async () => {
    let blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png', 1.0));
    if (!blob) {
      renderSocialCanvas(2);
      blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png', 1.0));
    }
    return blob;
  };

  if (isMobile && navigator.share && navigator.canShare) {
    try {
      const blob = await exportPngBlob();
      if (blob) {
        const file = new File([blob], fileName, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            files: [file],
            title: shareTitle,
            text: shareText
          });
          return;
        }
      }
    } catch (err) {
      if (err.name === 'AbortError') return;
      console.warn('[Social Share] Fallback para download via Blob:', err);
    }
  }

  const blob = await exportPngBlob();
  if (blob) {
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.download = fileName;
    link.href = blobUrl;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(blobUrl), 4000);
  }

  if (isMobile && /iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    showMobileSaveHelper(canvas.toDataURL('image/png'), fileName);
  }
}

function showMobileSaveHelper(dataUrl, fileName) {
  let overlay = document.getElementById('social-mobile-save-overlay');
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = 'social-mobile-save-overlay';
    overlay.className = 'fixed inset-0 z-60 bg-black/85 backdrop-blur-md flex flex-col items-center justify-center p-4';
    overlay.innerHTML = `
      <div class="bg-white rounded-2xl max-w-sm w-full p-4 text-center shadow-2xl border border-[#cbd5e1] space-y-3">
        <div class="flex items-center justify-between border-b border-[#cbd5e1] pb-2">
          <span class="text-xs font-black text-black">Salvar Imagem no Celular</span>
          <button type="button" onclick="this.closest('#social-mobile-save-overlay').remove()" class="p-1 text-black font-bold text-sm">✕</button>
        </div>
        <p class="text-xs text-black/80 font-medium">
          <strong>Toque e segure</strong> o dedo sobre a imagem abaixo e selecione <strong>"Salvar Imagem"</strong> para guardar no seu Fotos/Galeria.
        </p>
        <div class="max-h-[50vh] overflow-hidden rounded-xl border border-[#cbd5e1] flex items-center justify-center bg-[#f4f1ea]">
          <img id="social-mobile-helper-img" src="" class="max-h-[48vh] w-auto object-contain" />
        </div>
        <button type="button" onclick="this.closest('#social-mobile-save-overlay').remove()" class="w-full py-2 bg-[#f07a53] text-white rounded-xl font-black text-xs">
          Entendi, fechar
        </button>
      </div>
    `;
    document.body.appendChild(overlay);
  }
  const img = document.getElementById('social-mobile-helper-img');
  if (img) img.src = dataUrl;
}

export async function downloadSocialCard() {
  await downloadSocialCurrentFormat();
}

// Exportações globais para o HTML
if (typeof window !== 'undefined') {
  window.socialState = socialState;
  window.openSocialModalTempoAgora = openSocialModalTempoAgora;
  window.openSocialModalChuva = openSocialModalChuva;
  window.openSocialModalVento = openSocialModalVento;
  window.openSocialModalWithTab = openSocialModalWithTab;
  window.openSocialModal = function(param) {
    if (param === 'tempo' || param === 'tempo_agora') openSocialModalTempoAgora();
    else if (param === 'vento') openSocialModalVento();
    else openSocialModalChuva(param || '24h');
  };
  window.closeSocialModalChuva = closeSocialModalChuva;
  window.setSocialTab = setSocialTab;
  window.setSocialWindMetric = setSocialWindMetric;
  window.setSocialFormat = setSocialFormat;
  window.setSocialHorizon = setSocialHorizon;
  window.handleSocialHoursInput = handleSocialHoursInput;
  window.toggleSocialHoje = toggleSocialHoje;
  window.toggleSocialCustomPeriod = toggleSocialCustomPeriod;
  window.applySocialCustomPreset = applySocialCustomPreset;
  window.setSocialCustomDates = setSocialCustomDates;
  window.setSocialCardTheme = setSocialCardTheme;
  window.handleSocialSearch = handleSocialSearch;
  window.toggleOnlyActive = toggleOnlyActive;
  window.setSocialStationsFilter = setSocialStationsFilter;
  window.toggleStationSelection = toggleStationSelection;
  window.toggleSocialChipsDrawer = toggleSocialChipsDrawer;
  window.refreshSocialStationsData = refreshSocialStationsData;
  window.downloadSocialCurrentFormat = downloadSocialCurrentFormat;
  window.downloadSocialFormat = downloadSocialFormat;
  window.downloadSocialCard = downloadSocialCard;
  window.getStationRainForSocial = getStationRainForSocial;
  window.getStationWindAndGust = getStationWindAndGust;
  window.renderSocialCanvas = renderSocialCanvas;
  window.renderSocialCanvasTempoAgora = renderSocialCanvasTempoAgora;
  window.renderSocialCanvasChuva = renderSocialCanvasChuva;
  window.renderSocialCanvasVento = renderSocialCanvasVento;
  window.renderSocialCanvasSemanal = renderSocialCanvasSemanal;
  window.openSocialModalSemanal = openSocialModalSemanal;
}
