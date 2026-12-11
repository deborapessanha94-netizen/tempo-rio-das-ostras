import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowDownToLine,
  ArrowUp,
  BookOpen,
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudRain,
  CloudSun,
  Compass,
  Copy,
  Download,
  Droplets,
  ExternalLink,
  Eye,
  Film,
  Flame,
  Gauge,
  Images,
  Info,
  MapPin,
  Menu,
  Moon,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  Sun,
  Sunrise,
  Thermometer,
  Umbrella,
  Waves,
  WifiOff,
  Camera,
  Smartphone,
  SunMedium,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import {
  AcumuladosDataset,
  BalneabilidadeDataset,
  BoletimMetadata,
  BoletimTurnoRow,
  DailyImagesDataset,
  EstacaoPluvio,
  HistoricoEstacoesDataset,
  IneaCheiasStation,
  IneaMacaeOstrasDataset,
  InmetAviso,
  MarinhaAvisoItem,
  MarinhaAvisos,
  HeatIndicesDataset,
  OpenMeteoData,
  OrlaDataset,
  SITE_BASE,
  TabuaMares,
  WindRoseDataset,
  computeStationRainInRange,
  degToCompass,
  hasStationRainBuckets,
  enrichAcumuladosWithLiveTelemetry,
  fetchBasinRiversLive,
  fetchBoletimMetaLive,
  fetchHistoricoLive,
  fetchImagensDiariasLive,
  fetchInmetAvisosLive,
  fetchMarinhaAvisosLive,
  loadAllLiveSiteData,
  readCachedSiteSnapshot,
  selectLiveWindStation,
  wmoToPtBr,
} from './services/siteData';
import {
  computeCurrentTideEstimate,
  getCotaToneClasses,
  normalizeBasinStations,
} from './services/basinRivers';
import {
  buildDailyForecastCardModels,
  splitPillarParenDetail,
} from './services/forecastDailyCards';
import { ForecastWeatherIcon } from './components/ForecastWeatherIcon';
import {
  CENTRAL_EMERGENCIAS,
  PLANCON_AREAS_VULNERAVEIS,
  PLANCON_EL_NINO,
  PLANCON_EL_NINO_PDF_URL,
  PLANCON_LIMIARES,
  PLANCON_META,
  PLANCON_NIVEIS_OPERACIONAIS,
  PLANCON_NIVEIS_RISCO,
  PLANCON_PDF_URL,
  PLANCON_RESPOSTA_MUNICIPAL,
  REDEC_1_MUNICIPIOS,
} from './data/planconStatic';
import { ChartMetric, HourlyChart } from './components/HourlyChart';
import { buildHarmonizedHourlyPoints } from './services/forecastHarmonizer';
import { exportChartToInstagramPng, InstagramFormat } from './utils/exportChartInstagram';
import { exportHeatIndicesToInstagramPng } from './utils/exportHeatInstagram';
import { exportWindRoseToInstagramPng } from './utils/exportWindRoseInstagram';
import {
  exportAllPanoramaSlidesPng,
  exportPanoramaCaptionTxt,
  exportPanoramaRankingCard4kPng,
  exportPanoramaReelsVideo,
  REELS_SLIDE_DURATIONS_MS,
  exportPanoramaSlidePng,
} from './utils/exportPanoramaInstagram';
import { RiverChart } from './components/RiverChart';
import { buildMergedDailyHistoryMap, HistoricoCalendarSection } from './components/HistoricoCalendarSection';
import {
  COR_HEAT_LEVELS,
  ROTHFUSZ_COEFFICIENTS,
  classifyInstantHeatBand,
  computeHeatIndexBreakdown,
  recomputeLiveHeatIndices,
} from './services/heatIndex';
import { recomputeLiveWindRose, type WindRosePeriodKey } from './services/windRose';
import { classifyRainPlancon, classifyWindPlancon, isIneaBoletimFreshForDate,
} from './services/liveRainConsensus';
import { SocialExportModal } from './components/SocialExportModal';
import { PwaInstallModal } from './components/PwaInstallModal';
import { HeatStationsMap } from './components/HeatStationsMap';
import { MIN_WIND_SAMPLES, WindRoseChart } from './components/WindRoseChart';
import { DailyImagesSection } from './components/DailyImagesSection';

type SectionTab = 'previsao' | 'chuva' | 'rio' | 'orla' | 'alertas' | 'calor' | 'vento' | 'boletim' | 'imagens' | 'panorama' | 'glossario';
type PlanconSubTab = 'limiares' | 'bairros' | 'niveis' | 'resposta' | 'elnino';

const NAV_ITEMS: { id: SectionTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'previsao', label: 'Previsão & Tempo', icon: CloudSun },
  { id: 'chuva', label: 'Acumulados Chuva', icon: CloudRain },
  { id: 'rio', label: 'Nível do Rio', icon: Waves },
  { id: 'orla', label: 'Orla & Praias', icon: Umbrella },
  { id: 'alertas', label: 'Alertas & Sinótico', icon: ShieldAlert },
  { id: 'calor', label: 'Índices de Calor', icon: Flame },
  { id: 'vento', label: 'Rosa dos Ventos', icon: Compass },
  { id: 'boletim', label: 'Boletim 16 Turnos', icon: CalendarClock },
  { id: 'imagens', label: 'Imagens Diárias', icon: Images },
  { id: 'panorama', label: 'Panorama Mensal', icon: Film },
  { id: 'glossario', label: 'Glossário', icon: BookOpen },
];

const TAB_SUBSECTIONS: Record<SectionTab, { id: string; label: string; shortLabel?: string }[]> = {
  previsao: [
    { id: 'tempo-agora', label: 'Tempo Agora', shortLabel: 'Tempo Agora' },
    { id: 'graficos', label: 'Gráficos de Tendência', shortLabel: 'Gráficos' },
    { id: 'proximos-dias', label: 'Previsão dos Próximos Dias', shortLabel: 'Próximos Dias' },
    { id: 'sinotico', label: 'Panorama Sinótico Geral', shortLabel: 'Sinótico' },
    { id: 'plancon', label: 'Plano de Contingência (PLANCON)', shortLabel: 'PLANCON' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  chuva: [
    { id: 'resumo', label: 'Resumo & KPIs de Chuva', shortLabel: 'Resumo' },
    { id: 'calendario', label: 'Calendário Diário (Chuva & Vento)', shortLabel: 'Calendário' },
    { id: 'cards', label: '8 Estações da Rede', shortLabel: '8 Estações' },
    { id: 'tabela', label: 'Tabela Comparativa', shortLabel: 'Tabela' },
    { id: 'planilha', label: 'Histórico em Planilha', shortLabel: 'Planilha' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  rio: [
    { id: 'cota', label: 'Cota Atual & Calha do Rio', shortLabel: 'Cota Atual' },
    { id: 'historico', label: 'Histórico Telemétrico 24h & 10d', shortLabel: 'Histórico' },
    { id: 'macae', label: 'Rios da Região (Macaé & RH-VIII)', shortLabel: 'Rios Região' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  orla: [
    { id: 'mar', label: 'Condições do Mar & Ondas', shortLabel: 'Mar & Ondas' },
    { id: 'mares', label: 'Tábua de Marés', shortLabel: 'Marés' },
    { id: 'balnear', label: 'Balneabilidade das Praias', shortLabel: 'Balneabilidade' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  alertas: [
    { id: 'avisos', label: 'Alertas Meteorológicos Vigentes', shortLabel: 'Alertas' },
    { id: 'cemaden', label: 'Riscos Geo-Hidrológicos (CEMADEN)', shortLabel: 'CEMADEN' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  calor: [
    { id: 'agora', label: 'Nível COR & Estações Agora (Tempo Real)', shortLabel: 'Agora' },
    { id: 'previsao', label: 'Projeção 8 Dias (COR-Rio NC1–NC5)', shortLabel: '8 Dias COR' },
    { id: 'oficiais', label: 'Painel Oficial EHF (Clima & Saúde / SES-RJ)', shortLabel: 'EHF MS/RJ' },
    { id: 'protocolo', label: 'Equação Rothfusz, Calculadora & Protocolo COR', shortLabel: 'Fórmula & COR' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  vento: [
    { id: 'rosa', label: 'Rosa dos Ventos (Estações & Rede)', shortLabel: 'Rosa Ao Vivo' },
    { id: 'diario', label: 'Tendência Diária & Giro dos Ventos', shortLabel: 'Diário' },
    { id: 'previsao', label: 'Rosa Prevista (7 Dias NWP)', shortLabel: 'Previsão 7d' },
    { id: 'quadrantes', label: 'Interpretação Costeira & Critérios', shortLabel: 'Critérios' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  boletim: [
    { id: 'turnos', label: 'Previsão Operacional 16 Turnos', shortLabel: '16 Turnos' },
    { id: 'meteogramas', label: 'Meteogramas Numéricos', shortLabel: 'Meteogramas' },
    { id: 'telefones', label: 'Telefones Úteis & Pronta Resposta', shortLabel: 'Telefones' },
    { id: 'all', label: 'Ver Todas as Seções', shortLabel: 'Ver Tudo' },
  ],
  imagens: [
    { id: 'pacote-atual', label: 'Todas Prontas (Acervo Completo)', shortLabel: 'Todas' },
    { id: 'diario', label: 'Diárias 06h / 18h (Stories & Calor)', shortLabel: 'Diárias 06h/18h' },
    { id: 'semanal', label: 'Domingo (Semanal & Técnico)', shortLabel: 'Domingo' },
    { id: 'balneabilidade', label: 'Balneabilidade INEA', shortLabel: 'Balneabilidade' },
    { id: 'mensal-inst', label: 'Mensal (El Niño) & Institucionais', shortLabel: 'Mensal & Inst.' },
  ],
  panorama: [
    { id: 'video', label: 'Vídeo Reels (9:16)', shortLabel: 'Vídeo' },
    { id: 'feed', label: 'Carrossel Feed (4:5)', shortLabel: 'Feed' },
    { id: 'stories', label: 'Stories / Reels (9:16)', shortLabel: 'Stories' },
    { id: 'legenda', label: 'Legenda Formatada', shortLabel: 'Legenda' },
  ],
  glossario: [
    { id: 'all', label: 'Glossário Completo', shortLabel: 'Ver Tudo' },
    { id: 'siglas', label: 'Siglas & Termos Técnicos', shortLabel: 'Siglas' },
    { id: 'escalas', label: 'Escalas (Rio, Vento, Calor)', shortLabel: 'Escalas' },
  ],
};

const LOGO_LIGHT = './img/logo-dark-text.png';
const LOGO_DARK = './img/logo-transparent.png';

const PANORAMA_SLIDES = [
  { title: 'Abertura Oficial • Os 3 Grandes Números', file: 'lamina_01_abertura_outubro_2026.png' },
  { title: 'Volume Total de Chuva e Pico do Mês', file: 'lamina_02_volume_chuva_outubro_2026.png' },
  { title: 'Ranking de Chuva por Bairro / Estação', file: 'lamina_03_ranking_estacoes_outubro_2026.png' },
  { title: 'Ventos e Extremos Térmicos', file: 'lamina_04_ventos_extremos_termicos_outubro_2026.png' },
  { title: 'O Que Comandou o Tempo (Sistemas)', file: 'lamina_05_sistemas_meteorologicos_outubro_2026.png' },
  { title: 'Encerramento Oficial e Chamada de Ação', file: 'lamina_06_encerramento_oficial_outubro_2026.png' },
];

function formatDateBr(iso: string): string {
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}`;
}

function getStationRainByHours(st: EstacaoPluvio, hours: number): number | null {
  const h = Math.max(1, Math.min(96, Math.round(hours)));
  if (h === 1) return st.chuva_1h;
  if (h === 4) return st.chuva_4h;
  if (h === 6 && st.chuva_6h !== undefined) return st.chuva_6h;
  if (h === 12) return st.chuva_12h;
  if (h === 24) return st.chuva_24h;
  if (h === 36 && st.chuva_36h !== undefined) return st.chuva_36h;
  if (h === 48) return st.chuva_48h;
  if (h === 96) return st.chuva_96h;

  const anchors: { h: number; v: number | null | undefined }[] = [
    { h: 0, v: 0 },
    { h: 1, v: st.chuva_1h },
    { h: 4, v: st.chuva_4h },
    ...(st.chuva_6h !== undefined ? [{ h: 6, v: st.chuva_6h }] : []),
    { h: 12, v: st.chuva_12h },
    { h: 24, v: st.chuva_24h },
    ...(st.chuva_36h !== undefined ? [{ h: 36, v: st.chuva_36h }] : []),
    { h: 48, v: st.chuva_48h },
    { h: 96, v: st.chuva_96h },
  ].filter((a) => a.v !== null && a.v !== undefined);

  if (anchors.length <= 1) return null;
  for (let i = 1; i < anchors.length; i++) {
    const prev = anchors[i - 1];
    const curr = anchors[i];
    if (h <= curr.h) {
      const ratio = (h - prev.h) / Math.max(1, curr.h - prev.h);
      const prevVal = Number(prev.v ?? 0);
      const currVal = Math.max(prevVal, Number(curr.v ?? 0));
      return prevVal + (currVal - prevVal) * ratio;
    }
  }
  return Number(anchors[anchors.length - 1].v ?? 0);
}

function getBrtDateTimeLocalBounds() {
  const fmt = (ms: number) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date(ms));
    const g = (t: string) => parts.find((p) => p.type === t)?.value || '00';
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
    todayDate: today.date,
    yesterdayDate: yesterday.date,
    yesterday18: `${yesterday.date}T18:00`,
    today18: `${today.date}T18:00`,
    today00: `${today.date}T00:00`,
    yesterday00: `${yesterday.date}T00:00`,
    yesterday2359: `${yesterday.date}T23:59`,
    nowLocal: `${today.date}T${today.hhmm}`,
  };
}

function parseBrtInputMs(dtLocal: string): number {
  const s = String(dtLocal || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) return NaN;
  return Date.parse(`${s.slice(0, 16)}:00-03:00`);
}

function formatShortBrtPeriod(startLocal: string, endLocal: string): string {
  const fmtOne = (s: string) => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}:\d{2})/);
    return m ? `${m[3]}/${m[2]} ${m[4]}` : s || '--';
  };
  return `${fmtOne(startLocal)} → ${fmtOne(endLocal)}`;
}

function parseAnyBrtTimestampMs(raw?: string | null): number {
  if (!raw) return 0;
  const s = String(raw).trim();
  // DD/MM/YYYY HH:mm(:ss)? or DD/MM/YYYY às HH:mm
  const mBrDt = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s*(?:às|as)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?/i);
  if (mBrDt) {
    const [, dd, mm, yyyy, hh = '12', min = '00', ss = '00'] = mBrDt;
    const ms = Date.parse(`${yyyy}-${mm}-${dd}T${hh.padStart(2, '0')}:${min}:${ss}-03:00`);
    return Number.isNaN(ms) ? 0 : ms;
  }
  // YYYY-MM-DD HH:mm:ss
  const mSql = s.match(/^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}(?::\d{2})?)$/);
  if (mSql) {
    const tPart = mSql[2].length === 5 ? `${mSql[2]}:00` : mSql[2];
    const ms = Date.parse(`${mSql[1]}T${tPart}-03:00`);
    return Number.isNaN(ms) ? 0 : ms;
  }
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? 0 : ms;
}

function formatSourceFreshness(rawDateOrIso: string | null | undefined, sourceName: string, nowMs: number) {
  const tsMs = parseAnyBrtTimestampMs(rawDateOrIso);
  if (!tsMs) {
    return {
      text: `Dados sem horário confirmado — Fonte: ${sourceName}`,
      ageLabel: 'sem horário',
      dateLabel: rawDateOrIso || 'Indisponível',
      isStaleOver24h: false,
      ageHours: 0,
    };
  }
  const diffMs = Math.max(0, nowMs - tsMs);
  const diffMin = Math.floor(diffMs / 60_000);
  const diffHours = diffMs / 3_600_000;
  const isStaleOver24h = diffHours > 24;
  let ageLabel = 'agora';
  if (diffMin < 1) ageLabel = 'há menos de 1 min';
  else if (diffMin < 60) ageLabel = `há ${diffMin} min`;
  else if (diffHours < 48) ageLabel = `há ${Math.floor(diffHours)}h`;
  else ageLabel = `há ${Math.floor(diffHours / 24)} dias`;

  const dateLabel = new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'America/Sao_Paulo',
  }).format(new Date(tsMs));

  const prefix = isStaleOver24h
    ? `⚠ Fonte desatualizada (${ageLabel})`
    : `Atualizado ${ageLabel}`;
  return {
    text: `${prefix} — Fonte: ${sourceName} · Medição: ${dateLabel} BRT`,
    ageLabel,
    dateLabel,
    isStaleOver24h,
    ageHours: diffHours,
  };
}

function safeDisplayNumber(val: number | string | null | undefined, suffix = '', decimals?: number): string {
  if (val === null || val === undefined || val === '' || String(val).toLowerCase() === 'null') return '—';
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val);
  const formatted = decimals !== undefined ? num.toFixed(decimals) : String(num);
  return `${formatted}${suffix}`;
}

function formatForecastDayChipMeta(diaStr: string) {
  const raw = String(diaStr || '').trim();
  const bounds = getBrtDateTimeLocalBounds();
  const toBrDate = (isoDate: string) => {
    const [y, m, d] = isoDate.split('-');
    return `${d}/${m}/${y}`;
  };
  const todayBr = toBrDate(bounds.todayDate);
  const todayMidMs = Date.parse(`${bounds.todayDate}T12:00:00-03:00`);
  const tmrIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(todayMidMs + 24 * 3600 * 1000));
  const tomorrowBr = toBrDate(tmrIso);

  const fullMatch = raw.match(/(\d{2}\/\d{2}\/\d{4})/);
  const shortMatch = raw.match(/(\d{2}\/\d{2})/);
  const fullDate = fullMatch ? fullMatch[1] : '';
  const shortDate = shortMatch ? shortMatch[1] : '';

  const isToday = Boolean(fullDate && fullDate === todayBr);
  const isTomorrow = Boolean(fullDate && fullDate === tomorrowBr);

  const firstWord = raw.split(/[\s–—-]+/)[0] || '';
  const dayMap: Record<string, string> = {
    DOMINGO: 'Dom',
    SEGUNDA: 'Seg',
    TERÇA: 'Ter',
    TERCA: 'Ter',
    QUARTA: 'Qua',
    QUINTA: 'Qui',
    SEXTA: 'Sex',
    SÁBADO: 'Sáb',
    SABADO: 'Sáb',
  };
  const keyWord = firstWord.replace(/-FEIRA$/i, '').toUpperCase();
  const shortWeek = dayMap[keyWord] || (firstWord ? firstWord.slice(0, 3) : raw.slice(0, 6));

  const chipLabel = isToday
    ? `Hoje${shortDate ? ` · ${shortDate}` : ''}`
    : isTomorrow
      ? `Amanhã${shortDate ? ` · ${shortDate}` : ''}`
      : `${shortWeek}${shortDate ? ` · ${shortDate}` : ''}`;

  return { chipLabel, shortWeek, shortDate, isToday, isTomorrow };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<SectionTab>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const t = p.get('tab') as SectionTab;
      if (t && ['previsao', 'chuva', 'rio', 'orla', 'alertas', 'calor', 'vento', 'boletim', 'imagens', 'panorama', 'glossario'].includes(t)) return t;
    } catch {}
    return 'previsao';
  });
  const [activeSub, setActiveSub] = useState<Record<SectionTab, string>>(() => {
    const defaults: Record<SectionTab, string> = {
      previsao: 'tempo-agora',
      chuva: 'resumo',
      rio: 'cota',
      orla: 'mar',
      alertas: 'avisos',
      calor: 'agora',
      vento: 'rosa',
      boletim: 'turnos',
      imagens: 'pacote-atual',
      panorama: 'video',
      glossario: 'all',
    };
    try {
      const p = new URLSearchParams(window.location.search);
      const s = p.get('sub');
      const t = (p.get('tab') as SectionTab) || 'previsao';
      if (s) defaults[t] = s;
    } catch {}
    return defaults;
  });

  const [isDark, setIsDark] = useState(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const theme = p.get('theme');
      if (theme === 'dark') return true;
      if (theme === 'light') return false;
      const saved = localStorage.getItem('theme');
      if (saved) return saved === 'dark';
    } catch {}
    return false;
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [showInstallModal, setShowInstallModal] = useState<boolean>(false);
  const [isAppInstalled, setIsAppInstalled] = useState<boolean>(false);

  useEffect(() => {
    try {
      const isStandalone =
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as any).standalone === true;
      if (isStandalone) setIsAppInstalled(true);
    } catch {}

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', () => {
      setIsAppInstalled(true);
      setDeferredPrompt(null);
    });

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, []);

  // Hydration instantânea via localStorage SWR (evita "--" por 6 segundos na reabertura)
  const initialSwr = useMemo(() => readCachedSiteSnapshot(), []);
  const [nowClockMs, setNowClockMs] = useState<number>(() => Date.now());

  // Live datasets
  const [loading, setLoading] = useState(!initialSwr);
  const [syncing, setSyncing] = useState(false);
  const [acumulados, setAcumulados] = useState<AcumuladosDataset | null>(() => initialSwr?.acumulados ?? null);
  const [boletimOficial, setBoletimOficial] = useState<BoletimTurnoRow[]>(() => initialSwr?.boletimOficial ?? []);
  const [boletimMeta, setBoletimMeta] = useState<BoletimMetadata | null>(() => initialSwr?.boletimMeta ?? null);
  const [inmetAvisos, setInmetAvisos] = useState<InmetAviso[]>(() => initialSwr?.inmetAvisos ?? []);
  const [marinhaAvisos, setMarinhaAvisos] = useState<MarinhaAvisos | null>(() => initialSwr?.marinhaAvisos ?? null);
  const [orla, setOrla] = useState<OrlaDataset | null>(() => initialSwr?.orla ?? null);
  const [balneabilidade, setBalneabilidade] = useState<BalneabilidadeDataset | null>(() => initialSwr?.balneabilidade ?? null);
  const [tabuaMares, setTabuaMares] = useState<TabuaMares | null>(() => initialSwr?.tabuaMares ?? null);
  const [ineaCheias, setIneaCheias] = useState<IneaCheiasStation[] | null>(() => initialSwr?.ineaCheias ?? null);
  const [ineaMacaeOstras, setIneaMacaeOstras] = useState<IneaMacaeOstrasDataset | null>(() => initialSwr?.ineaMacaeOstras ?? null);
  const [historico, setHistorico] = useState<HistoricoEstacoesDataset | null>(() => initialSwr?.historico ?? null);
  const [heatIndices, setHeatIndices] = useState<HeatIndicesDataset | null>(() => initialSwr?.heatIndices ?? null);
  const [windRoseData, setWindRoseData] = useState<WindRoseDataset | null>(() => initialSwr?.windRose ?? null);
  const [imagensDiarias, setImagensDiarias] = useState<DailyImagesDataset | null>(() => initialSwr?.imagensDiarias ?? null);
  const [openMeteo, setOpenMeteo] = useState<OpenMeteoData | null>(() => initialSwr?.openMeteo ?? null);

  // Inner controls
  const [chartMetric, setChartMetric] = useState<ChartMetric>(() => {
    try {
      const m = new URLSearchParams(window.location.search).get('metric') as ChartMetric;
      if (m && ['temp', 'rain', 'wind', 'pressure', 'humidity'].includes(m)) return m;
    } catch {}
    return 'temp';
  });
  const [horizonCount, setHorizonCount] = useState<number>(() => {
    try {
      const h = parseInt(new URLSearchParams(window.location.search).get('horizon') || '', 10);
      if (h > 0) return h;
    } catch {}
    return 192;
  });
  const [chartDayFilter, setChartDayFilter] = useState<string>(() => {
    try {
      const d = new URLSearchParams(window.location.search).get('day');
      if (d) return d;
    } catch {}
    return 'all';
  });
  const [showChartValues, setShowChartValues] = useState<boolean>(true);
  const [selectedRainSourceDayIdx, setSelectedRainSourceDayIdx] = useState<number>(0);
  const [openChartMenu, setOpenChartMenu] = useState<'metric' | 'period' | 'instagram' | null>(null);
  const [chartExportTheme, setChartExportTheme] = useState<'auto' | 'dark' | 'light'>('auto');
  const [chartExportingFmt, setChartExportingFmt] = useState<InstagramFormat | null>(null);
  const [chartExportDone, setChartExportDone] = useState<string | null>(null);
  const chartToolbarRef = useRef<HTMLDivElement | null>(null);

  const [simTempC, setSimTempC] = useState<string>('32.0');
  const [simRhPct, setSimRhPct] = useState<string>('76');
  const [heatExportMenuOpen, setHeatExportMenuOpen] = useState(false);
  const [heatExportTheme, setHeatExportTheme] = useState<'auto' | 'dark' | 'light'>('auto');
  const [heatExportingFmt, setHeatExportingFmt] = useState<InstagramFormat | null>(null);
  const [heatExportDone, setHeatExportDone] = useState<string | null>(null);
  const heatExportMenuRef = useRef<HTMLDivElement | null>(null);

  const [windRosePeriod, setWindRosePeriod] = useState<WindRosePeriodKey>('hoje');
  const [windRoseStation, setWindRoseStation] = useState<string>('REDE');
  const [windRoseForecastHorizon, setWindRoseForecastHorizon] = useState<'hoje' | 'prox_3d' | 'prox_7d'>('prox_7d');
  const [windRoseShowAllDays, setWindRoseShowAllDays] = useState<boolean>(false);
  const [windExportMenuOpen, setWindExportMenuOpen] = useState(false);
  const [windExportTheme, setWindExportTheme] = useState<'auto' | 'dark' | 'light'>('auto');
  const [windExportingFmt, setWindExportingFmt] = useState<InstagramFormat | null>(null);
  const [windExportDone, setWindExportDone] = useState<string | null>(null);
  const windExportMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openChartMenu && !heatExportMenuOpen && !windExportMenuOpen) return;
    const onDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (openChartMenu && chartToolbarRef.current && !chartToolbarRef.current.contains(target)) {
        setOpenChartMenu(null);
      }
      if (heatExportMenuOpen && heatExportMenuRef.current && !heatExportMenuRef.current.contains(target)) {
        setHeatExportMenuOpen(false);
      }
      if (windExportMenuOpen && windExportMenuRef.current && !windExportMenuRef.current.contains(target)) {
        setWindExportMenuOpen(false);
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setOpenChartMenu(null);
        setHeatExportMenuOpen(false);
        setWindExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [openChartMenu, heatExportMenuOpen, windExportMenuOpen]);

  const [planconTab, setPlanconTab] = useState<PlanconSubTab>('limiares');

  const [networkFilter, setNetworkFilter] = useState<'all' | 'pws' | 'cemaden' | 'inea'>('all');
  const [rainRangeMode, setRainRangeMode] = useState<'horizon' | 'custom'>('horizon');
  const [customStartLocal, setCustomStartLocal] = useState<string>(() => getBrtDateTimeLocalBounds().yesterday18);
  const [customEndLocal, setCustomEndLocal] = useState<string>(() => getBrtDateTimeLocalBounds().today18);
  const [rainHorizonHours, setRainHorizonHours] = useState<number>(24);
  const [rainHorizonInput, setRainHorizonInput] = useState<string>('24');
  const selectRainHorizon = (hours: number) => {
    const clamped = Math.max(1, Math.min(96, Math.round(hours)));
    setRainRangeMode('horizon');
    setRainHorizonHours(clamped);
    setRainHorizonInput(String(clamped));
  };
  const applyCustomPeriodPreset = (preset?: '18_18' | 'hoje' | 'ontem') => {
    const b = getBrtDateTimeLocalBounds();
    if (preset === '18_18') {
      setCustomStartLocal(b.yesterday18);
      setCustomEndLocal(b.today18);
    } else if (preset === 'hoje') {
      setCustomStartLocal(b.today00);
      setCustomEndLocal(b.nowLocal);
    } else if (preset === 'ontem') {
      setCustomStartLocal(b.yesterday00);
      setCustomEndLocal(b.yesterday2359);
    }
    setRainRangeMode('custom');
    if (!hasStationRainBuckets()) {
      runLiveStationsRefresh(false, false);
    }
  };
  const customStartMs = parseBrtInputMs(customStartLocal);
  const customEndMs = parseBrtInputMs(customEndLocal);
  const isCustomPeriodValid = Number.isFinite(customStartMs) && Number.isFinite(customEndMs) && customEndMs > customStartMs;
  const customPeriodLabel = formatShortBrtPeriod(customStartLocal, customEndLocal);
  const activeRainPeriodLabel = rainRangeMode === 'custom' ? customPeriodLabel : `${rainHorizonHours}h`;
  const isHorizonActive = (h: number) => rainRangeMode === 'horizon' && rainHorizonHours === h;
  const openChuvaCardModal = () =>
    (window as any).openSocialModalChuva?.(
      rainRangeMode === 'custom'
        ? { mode: 'custom', startLocal: customStartLocal, endLocal: customEndLocal }
        : `${rainHorizonHours}h`
    );
  const renderCustomPeriodPicker = () => {
    const b = getBrtDateTimeLocalBounds();
    const presets: Array<{ id: '18_18' | 'hoje' | 'ontem'; label: string; start: string; end: string }> = [
      { id: '18_18', label: 'Ontem 18h → Hoje 18h', start: b.yesterday18, end: b.today18 },
      { id: 'hoje', label: 'Hoje 00h → Agora', start: b.today00, end: b.nowLocal },
      { id: 'ontem', label: 'Ontem 00h → 23:59', start: b.yesterday00, end: b.yesterday2359 },
    ];
    return (
      <div className="p-3 sm:p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#14213D] dark:text-white">
            <Calendar className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
            <span>Período específico (horário de Brasília · BRT)</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {presets.map((preset) => {
              const isMatch = customStartLocal === preset.start && customEndLocal === preset.end;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyCustomPeriodPreset(preset.id)}
                  className={`px-2 py-1 text-[11px] font-mono rounded-md border transition-colors cursor-pointer whitespace-nowrap ${
                    isMatch
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                      : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:flex lg:flex-wrap lg:items-center gap-2.5">
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#E5E5E5]/80">
            <span className="font-medium shrink-0 w-7">De:</span>
            <input
              type="datetime-local"
              value={customStartLocal}
              max={customEndLocal || undefined}
              onChange={(e) => {
                setCustomStartLocal(e.target.value);
                setRainRangeMode('custom');
              }}
              aria-label="Data e hora inicial do acumulado em Brasília"
              className="flex-1 sm:w-auto px-2.5 py-1.5 rounded-md border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] font-mono text-xs text-[#14213D] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#FF8244]"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-[#E5E5E5]/80">
            <span className="font-medium shrink-0 w-7">Até:</span>
            <input
              type="datetime-local"
              value={customEndLocal}
              min={customStartLocal || undefined}
              onChange={(e) => {
                setCustomEndLocal(e.target.value);
                setRainRangeMode('custom');
              }}
              aria-label="Data e hora final do acumulado em Brasília"
              className="flex-1 sm:w-auto px-2.5 py-1.5 rounded-md border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] font-mono text-xs text-[#14213D] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#FF8244]"
            />
          </label>
          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 lg:ml-auto">
            {isCustomPeriodValid ? (
              <span>
                Janela: <strong className="text-[#14213D] dark:text-white">{customPeriodLabel}</strong>
              </span>
            ) : (
              <span className="text-rose-600 dark:text-rose-400 font-medium">
                A data/hora final deve ser posterior à inicial.
              </span>
            )}
          </div>
        </div>
      </div>
    );
  };
  const [stationQuery, setStationQuery] = useState('');
  const [historyMode, setHistoryMode] = useState<'horario' | 'diario' | 'mensal'>('diario');
  const [histMonthFilter, setHistMonthFilter] = useState<string>('all');
  const [histDateFilter, setHistDateFilter] = useState<string>('');
  const [histRainOnly, setHistRainOnly] = useState<boolean>(false);
  const [histSortOrder, setHistSortOrder] = useState<'desc' | 'asc'>('desc');
  const [selectedCalendarIso, setSelectedCalendarIso] = useState<string | null>(null);

  const [riverInterval, setRiverInterval] = useState<'hourly' | 'all'>('all');
  const [riverDateFilter, setRiverDateFilter] = useState<string>('all');

  const [orlaDay, setOrlaDay] = useState<'d0' | 'd1' | 'd2'>('d0');
  const [forecastDayIdx, setForecastDayIdx] = useState<number>(0);
  const [forecastDayAutoSynced, setForecastDayAutoSynced] = useState<boolean>(false);
  const [forecastViewMode, setForecastViewMode] = useState<'carousel' | 'all'>('carousel');
  const forecastTouchStartRef = useRef<{ x: number; y: number } | null>(null);
  const forecastStripRef = useRef<HTMLDivElement | null>(null);
  const forecastCardRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const days = boletimMeta?.dias_resumo;
    if (!Array.isArray(days) || days.length === 0 || forecastDayAutoSynced) return;
    const todayIdx = days.findIndex((d) => formatForecastDayChipMeta(d.dia).isToday);
    setForecastDayIdx(todayIdx >= 0 ? todayIdx : 0);
    setForecastDayAutoSynced(true);
  }, [boletimMeta?.dias_resumo, forecastDayAutoSynced]);

  useEffect(() => {
    const strip = forecastStripRef.current;
    const cardBtn = forecastCardRefs.current[forecastDayIdx];
    if (!strip || !cardBtn) return;
    const targetLeft = cardBtn.offsetLeft - strip.clientWidth / 2 + cardBtn.clientWidth / 2;
    strip.scrollTo({ left: Math.max(0, targetLeft), behavior: 'smooth' });
  }, [forecastDayIdx]);

  const [selectedBoletimDate, setSelectedBoletimDate] = useState<string>('');
  const [showFullBoletimTable, setShowFullBoletimTable] = useState<boolean>(false);
  const [meteoView, setMeteoView] = useState<'cptec' | 'inmet' | 'wwatch' | 'carta_inmet'>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const m = p.get('meteo') as 'cptec' | 'inmet' | 'wwatch' | 'carta_inmet';
      if (m && ['cptec', 'inmet', 'wwatch', 'carta_inmet'].includes(m)) return m;
    } catch {}
    return 'cptec';
  });
  const [cemadenSubView, setCemadenSubView] = useState<'sintese' | 'nacional' | 'mapas'>('sintese');

  const [alertaFiltroLocal, setAlertaFiltroLocal] = useState<'todos' | 'ostras' | 'outros'>('todos');
  const [panoramaSlideIdx, setPanoramaSlideIdx] = useState(0);
  const [copiedCaption, setCopiedCaption] = useState(false);
  const [exportingPanoramaMode, setExportingPanoramaMode] = useState<'video' | 'slide' | 'all' | 'ranking' | null>(null);
  const [panoramaExportProgress, setPanoramaExportProgress] = useState<string>('');

  const subSection = activeSub[activeTab];
  const showSub = (id: string) => subSection === 'all' || subSection === id;

  const setSubForTab = (tab: SectionTab, subId: string) => {
    setActiveSub((prev) => ({ ...prev, [tab]: subId }));
  };

  const acumuladosRef = useRef<AcumuladosDataset | null>(null);
  const lastLiveSyncMsRef = useRef<number>(0);
  const lastHistoricoSyncMsRef = useRef<number>(0);

  useEffect(() => {
    acumuladosRef.current = acumulados;
  }, [acumulados]);

  const [syncingMarinha, setSyncingMarinha] = useState(false);
  const [lastAlertsSyncBrt, setLastAlertsSyncBrt] = useState<string | null>(null);

  const formatNowBrtClock = () =>
    new Intl.DateTimeFormat('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date());

  const refreshAlertasLive = async () => {
    setSyncingMarinha(true);
    try {
      const [mLive, inmetLive, metaLive, basinLive] = await Promise.all([
        fetchMarinhaAvisosLive(),
        fetchInmetAvisosLive(),
        fetchBoletimMetaLive(),
        fetchBasinRiversLive(),
      ]);
      if (mLive) setMarinhaAvisos(mLive);
      if (inmetLive) setInmetAvisos(inmetLive);
      if (basinLive.ineaCheias) setIneaCheias(basinLive.ineaCheias);
      if (basinLive.ineaMacaeOstras) setIneaMacaeOstras(basinLive.ineaMacaeOstras);
      if (metaLive) {
        setBoletimMeta((prev) => {
          if (!prev) return metaLive;
          const prevEpoch = Number((prev as any).generation_epoch_ms || 0);
          const nextEpoch = Number((metaLive as any).generation_epoch_ms || 0);
          if (nextEpoch <= prevEpoch) return prev;
          return {
            ...prev,
            cemaden_riscos: metaLive.cemaden_riscos || prev.cemaden_riscos,
            inea_boletim_hidrometeorologico:
              metaLive.inea_boletim_hidrometeorologico || prev.inea_boletim_hidrometeorologico,
            alertas_estruturados: metaLive.alertas_estruturados || prev.alertas_estruturados,
            orla_condicoes: metaLive.orla_condicoes || prev.orla_condicoes,
            kpis: metaLive.kpis || prev.kpis,
            sinopse_geral: metaLive.sinopse_geral || prev.sinopse_geral,
            sinopse_estruturada: metaLive.sinopse_estruturada || prev.sinopse_estruturada,
            dias_resumo: metaLive.dias_resumo || prev.dias_resumo,
            impactos_bairros: metaLive.impactos_bairros || prev.impactos_bairros,
            analise_precipitacao_multifonte: metaLive.analise_precipitacao_multifonte
              ? {
                  ...metaLive.analise_precipitacao_multifonte,
                }
              : prev.analise_precipitacao_multifonte,
          };
        });
      }
      setLastAlertsSyncBrt(formatNowBrtClock());
    } catch (e) {
      console.warn('Falha ao atualizar avisos oficiais:', e);
    } finally {
      setSyncingMarinha(false);
    }
  };

  const refreshHistoricoIfNeeded = async (force = false) => {
    const elapsed = Date.now() - lastHistoricoSyncMsRef.current;
    if (!force && elapsed < 120_000) return;
    try {
      const hLive = await fetchHistoricoLive();
      if (hLive) {
        lastHistoricoSyncMsRef.current = Date.now();
        setHistorico((prev) => {
          if (!prev) return hLive;
          const prevIso = Date.parse(prev.atualizacao_iso || '') || 0;
          const nextIso = Date.parse(hLive.atualizacao_iso || '') || 0;
          return nextIso >= prevIso ? hLive : prev;
        });
      }
    } catch (e) {
      console.warn('Falha ao atualizar historico/calendario:', e);
    }
  };

  const runLiveStationsRefresh = async (quickOnly = false, forceFullHistory = false) => {
    try {
      const live = await enrichAcumuladosWithLiveTelemetry(acumuladosRef.current, {
        quickOnly,
        forceFullHistory,
      });
      if (live) {
        acumuladosRef.current = live;
        setAcumulados(live);
        lastLiveSyncMsRef.current = Date.now();
      }
    } catch (e) {
      console.warn('Falha na sincronizacao ao vivo das estacoes:', e);
    }
  };

  const fetchAll = async (forceFullHistory = false) => {
    setSyncing(true);
    try {
      const res = await loadAllLiveSiteData({
        forceFullHistory,
        onFastBaseReady: (partial) => {
          if (partial.acumulados && !acumuladosRef.current) {
            acumuladosRef.current = partial.acumulados;
            setAcumulados(partial.acumulados);
          }
          if (partial.boletimOficial) setBoletimOficial((prev) => (prev.length ? prev : partial.boletimOficial));
          if (partial.boletimMeta) setBoletimMeta((prev) => prev || partial.boletimMeta);
          if (partial.inmetAvisos) setInmetAvisos((prev) => (prev.length ? prev : partial.inmetAvisos));
          if (partial.marinhaAvisos) setMarinhaAvisos((prev) => prev || partial.marinhaAvisos);
          if (partial.orla) setOrla((prev) => prev || partial.orla);
          if (partial.balneabilidade) setBalneabilidade((prev) => prev || partial.balneabilidade);
          if (partial.tabuaMares) setTabuaMares((prev) => prev || partial.tabuaMares);
          if (partial.heatIndices) setHeatIndices((prev) => prev || partial.heatIndices);
          if (partial.windRose) setWindRoseData((prev) => prev || partial.windRose);
          setLoading(false);
        },
      });
      if (res.acumulados) {
        acumuladosRef.current = res.acumulados;
        setAcumulados(res.acumulados);
        lastLiveSyncMsRef.current = Date.now();
      }
      if (res.boletimOficial) {
        setBoletimOficial(res.boletimOficial);
        if (
          res.boletimOficial.length > 0 &&
          (!selectedBoletimDate || !res.boletimOficial.some((r) => r.data_iso === selectedBoletimDate))
        ) {
          setSelectedBoletimDate(res.boletimOficial[0].data_iso);
        }
      }
      if (res.boletimMeta) setBoletimMeta(res.boletimMeta);
      if (res.inmetAvisos) setInmetAvisos(res.inmetAvisos);
      if (res.marinhaAvisos) setMarinhaAvisos(res.marinhaAvisos);
      setLastAlertsSyncBrt(formatNowBrtClock());
      if (res.orla) setOrla(res.orla);
      if (res.balneabilidade) setBalneabilidade(res.balneabilidade);
      if (res.tabuaMares) setTabuaMares(res.tabuaMares);
      if (res.ineaCheias) setIneaCheias(res.ineaCheias);
      if (res.ineaMacaeOstras) setIneaMacaeOstras(res.ineaMacaeOstras);
      if (res.historico) {
        setHistorico(res.historico);
        lastHistoricoSyncMsRef.current = Date.now();
      }
      if (res.heatIndices) setHeatIndices(res.heatIndices);
      if (res.windRose) setWindRoseData(res.windRose);
      if (res.imagensDiarias) setImagensDiarias(res.imagensDiarias);
      if (res.openMeteo) setOpenMeteo(res.openMeteo);
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  };

  useEffect(() => {
    const tickTimer = window.setInterval(() => setNowClockMs(Date.now()), 30_000);
    fetchAll(false);

    // Pulso rapido de 20s para acompanhar estacoes Weather Underground em tempo real
    const fastTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        runLiveStationsRefresh(true, false);
      }
    }, 20_000);

    // Sincronizacao completa das janelas de chuva e calendario (WU 5m/7d + CEMADEN 96h) a cada 60 segundos
    const stationsTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        runLiveStationsRefresh(false, false);
      }
    }, 60_000);

    // Verificacao prioritaria a cada 60s dos Avisos Oficiais (Marinha CHM + INMET Ao Vivo)
    const marinhaTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        refreshAlertasLive();
      }
    }, 60_000);

    // Recarga completa e reanálise multifonte ao vivo (Open-Meteo, INMET, CPTEC, INEA, Marinha) a cada 3 minutos
    const fullTimer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        fetchAll(false);
      }
    }, 180_000);

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastLiveSyncMsRef.current > 15_000) {
        const elapsed = Date.now() - lastLiveSyncMsRef.current;
        const needFull = elapsed > 60_000;
        runLiveStationsRefresh(!needFull, false);
        refreshAlertasLive();
        if (elapsed > 120_000) {
          refreshHistoricoIfNeeded(false);
        }
        if (elapsed > 180_000) {
          fetchAll(false);
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    (window as any).syncLiveStationsTelemetry = async (_force = true, quickOnly = false) => {
      await runLiveStationsRefresh(Boolean(quickOnly), !quickOnly);
    };

    return () => {
      window.clearInterval(tickTimer);
      window.clearInterval(fastTimer);
      window.clearInterval(stationsTimer);
      window.clearInterval(marinhaTimer);
      window.clearInterval(fullTimer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab === 'rio') {
      runLiveStationsRefresh(false, true);
    }
    if (activeTab === 'chuva') {
      const subChuva = activeSub.chuva;
      const forceHist = subChuva === 'calendario' || subChuva === 'cards' || subChuva === 'tabela' || subChuva === 'all';
      runLiveStationsRefresh(false, forceHist);
      refreshHistoricoIfNeeded(false);
    }
    if (activeTab === 'alertas' || activeTab === 'orla' || activeTab === 'rio') {
      refreshAlertasLive();
    }
    if (activeTab === 'imagens') {
      fetchImagensDiariasLive().then((imgs) => {
        if (imgs) setImagensDiarias(imgs);
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, activeSub.chuva]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) {
      root.classList.add('dark');
      try { localStorage.setItem('theme', 'dark'); } catch {}
    } else {
      root.classList.remove('dark');
      try { localStorage.setItem('theme', 'light'); } catch {}
    }
  }, [isDark]);

  const { hourlyPoints, allHourlyPoints, chartDayOptions } = useMemo(
    () => buildHarmonizedHourlyPoints(openMeteo, boletimOficial, boletimMeta, degToCompass, formatDateBr),
    [openMeteo, boletimOficial, boletimMeta]
  );

  const displayedChartPoints = useMemo(() => {
    if (chartDayFilter === 'all') return hourlyPoints;
    return allHourlyPoints.filter((p) => p.dayLabel === chartDayFilter);
  }, [chartDayFilter, hourlyPoints, allHourlyPoints]);

  const getEffectiveStationRain = (st: EstacaoPluvio): number | null => {
    if (rainRangeMode === 'custom') {
      return isCustomPeriodValid
        ? computeStationRainInRange(st.codigo, customStartMs, customEndMs, historico)
        : null;
    }
    return getStationRainByHours(st, rainHorizonHours);
  };

  const filteredStations = useMemo(() => {
    const list = acumulados?.estacoes ?? [];
    const filtered = list.filter((st) => {
      const matchesNet = networkFilter === 'all' || st.categoria === networkFilter;
      const q = stationQuery.trim().toLowerCase();
      const matchesQ =
        !q ||
        st.nome.toLowerCase().includes(q) ||
        (st.bairro || '').toLowerCase().includes(q) ||
        st.codigo.toLowerCase().includes(q);
      return matchesNet && matchesQ;
    });
    return filtered.slice().sort((a, b) => {
      if (a.categoria === 'inea' && b.categoria !== 'inea') return 1;
      if (b.categoria === 'inea' && a.categoria !== 'inea') return -1;
      const valA = getEffectiveStationRain(a) ?? -1;
      const valB = getEffectiveStationRain(b) ?? -1;
      if (valB !== valA) return valB - valA;
      return (a.nome_curto || a.nome).localeCompare(b.nome_curto || b.nome);
    });
  }, [acumulados, networkFilter, stationQuery, rainHorizonHours, rainRangeMode, customStartMs, customEndMs, historico]);

  const rainHorizonStats = useMemo(() => {
    const pluviometricas = (acumulados?.estacoes ?? []).filter((s) => s.categoria !== 'inea');
    const vals = pluviometricas
      .map((st) => ({ st, val: getEffectiveStationRain(st) }))
      .filter((item): item is { st: EstacaoPluvio; val: number } => item.val !== null);
    if (vals.length === 0) {
      if (rainRangeMode === 'custom') {
        return {
          avg: null,
          maxVal: null,
          maxName: isCustomPeriodValid ? 'Sem registros no período' : 'Defina início < fim',
        };
      }
      return {
        avg: acumulados?.resumo.media_chuva_24h ?? null,
        maxVal: acumulados?.resumo.maior_acumulado_24h ?? null,
        maxName: acumulados?.resumo.maior_estacao_nome || '--',
      };
    }
    const sum = vals.reduce((acc, item) => acc + item.val, 0);
    const top = vals.slice().sort((a, b) => b.val - a.val)[0];
    return {
      avg: sum / vals.length,
      maxVal: top.val,
      maxName: top.val > 0 ? top.st.nome_curto || top.st.nome : 'Sem chuva registrada no período',
    };
  }, [acumulados, rainHorizonHours, rainRangeMode, customStartMs, customEndMs, isCustomPeriodValid, historico]);

  const riverDates = useMemo(() => {
    const raw = acumulados?.estacao_rio_jundia?.historico_recente ?? [];
    return Array.from(new Set(raw.map((r) => r.datetime_brt.slice(0, 10)))).reverse();
  }, [acumulados]);

  const displayedRiverReadings = useMemo(() => {
    const raw = acumulados?.estacao_rio_jundia?.historico_recente ?? [];
    let scoped = raw;
    if (riverDateFilter === 'all' && raw.length > 0) {
      const latestMs = Date.parse(raw[raw.length - 1]?.datetime_brt || '');
      if (Number.isFinite(latestMs)) {
        const cutoff24h = latestMs - 24 * 3600 * 1000;
        scoped = raw.filter((r) => {
          const ms = Date.parse(r.datetime_brt || '');
          return Number.isFinite(ms) ? ms >= cutoff24h : true;
        });
      } else {
        scoped = raw.slice(-96);
      }
    } else if (riverDateFilter !== 'all') {
      scoped = raw.filter((r) => r.datetime_brt.startsWith(riverDateFilter));
    }
    return riverInterval === 'all' ? scoped : scoped.filter((r) => r.datetime_brt.includes(':00:00'));
  }, [acumulados, riverInterval, riverDateFilter]);

  const riverDayStats = useMemo(() => {
    if (displayedRiverReadings.length === 0) return null;
    const levels = displayedRiverReadings.map((r) => r.nivel);
    const min = Math.min(...levels);
    const max = Math.max(...levels);
    const latest = displayedRiverReadings[displayedRiverReadings.length - 1];
    return {
      min,
      max,
      variation: max - min,
      rain24h: latest?.chuva_24h ?? 0,
    };
  }, [displayedRiverReadings]);

  const histMonthOptions = useMemo(() => {
    return (historico?.resumo_mensal ?? []).map((m) => ({
      ano_mes: m.ano_mes,
      rotulo: m.rotulo_mes,
    }));
  }, [historico]);

  const filteredHistDaily = useMemo(() => {
    const mergedMap = buildMergedDailyHistoryMap(historico, acumulados, windRoseData);
    const list = Array.from(mergedMap.values()).sort((a, b) => a.data_iso.localeCompare(b.data_iso));
    const filtered = list.filter((d) => {
      const iso = d.data_iso || '';
      const br = d.data_br || '';
      const ym = (d as any).ano_mes || iso.slice(0, 7) || `${br.slice(6, 10)}-${br.slice(3, 5)}`;
      if (histMonthFilter !== 'all' && ym !== histMonthFilter) return false;
      const q = histDateFilter.trim().toLowerCase();
      if (q && !br.toLowerCase().includes(q) && !iso.toLowerCase().includes(q)) return false;
      if (histRainOnly && Number(d.chuva_total_media_mm ?? 0) <= 0 && Number(d.chuva_maior_estacao_mm ?? 0) <= 0) {
        return false;
      }
      return true;
    });
    return histSortOrder === 'desc' ? filtered.slice().reverse() : filtered;
  }, [historico, acumulados, windRoseData, histMonthFilter, histDateFilter, histRainOnly, histSortOrder]);

  const filteredHistHourly = useMemo(() => {
    const list = historico?.registros_horarios ?? [];
    const filtered = list.filter((h) => {
      const ym = h.data_iso.slice(0, 7);
      if (histMonthFilter !== 'all' && ym !== histMonthFilter) return false;
      const q = histDateFilter.trim().toLowerCase();
      if (q && !h.data_br.toLowerCase().includes(q) && !h.data_iso.toLowerCase().includes(q)) return false;
      if (histRainOnly && h.chuva_mm_hora <= 0 && h.chuva_max_estacao_mm <= 0) return false;
      return true;
    });
    const ordered = histSortOrder === 'desc' ? filtered.slice().reverse() : filtered;
    return ordered.slice(0, 120);
  }, [historico, histMonthFilter, histDateFilter, histRainOnly, histSortOrder]);

  const balnearSummary = useMemo(() => {
    const pts = balneabilidade?.pontos ?? [];
    const proprias = pts.filter((p) => p.status === 'PRÓPRIA');
    const improprias = pts.filter((p) => p.status !== 'PRÓPRIA');
    const total = pts.length;
    return {
      total,
      proprias,
      improprias,
      pctProprias: total > 0 ? Math.round((proprias.length / total) * 100) : 0,
      pctImproprias: total > 0 ? Math.round((improprias.length / total) * 100) : 0,
    };
  }, [balneabilidade]);

  const boletimDates = useMemo(() => {
    const map = new Map<string, string>();
    boletimOficial.forEach((row) => {
      if (!map.has(row.data_iso)) map.set(row.data_iso, row.dia_semana);
    });
    return Array.from(map.entries()).map(([data_iso, dia_semana]) => ({ data_iso, dia_semana }));
  }, [boletimOficial]);

  const activeBoletimShifts = useMemo(() => {
    const target = selectedBoletimDate || boletimDates[0]?.data_iso || '';
    return boletimOficial.filter((r) => r.data_iso === target);
  }, [boletimOficial, selectedBoletimDate, boletimDates]);

  const handleDownloadStationsCsv = () => {
    const headers = [
      'Codigo',
      'Estacao',
      'Bairro',
      'Rede',
      '1h',
      '4h',
      '12h',
      '24h',
      '48h',
      '96h',
      ...(rainRangeMode === 'custom' ? [`"Periodo_${customPeriodLabel}"`] : []),
    ];
    const rows = filteredStations.map((s) => [
      s.codigo,
      `"${s.nome}"`,
      `"${s.bairro || ''}"`,
      `"${s.rede}"`,
      s.chuva_1h ?? '',
      s.chuva_4h ?? '',
      s.chuva_12h ?? '',
      s.chuva_24h ?? '',
      s.chuva_48h ?? '',
      s.chuva_96h ?? '',
      ...(rainRangeMode === 'custom' ? [getEffectiveStationRain(s) ?? ''] : []),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'estacoes-rio-das-ostras.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadRiverCsv = () => {
    const headers = ['Data_BRT', 'Cota_m', 'Chuva_1h_mm', 'Chuva_24h_mm', 'Chuva_30d_mm'];
    const rows = displayedRiverReadings.map((r) => [
      r.datetime_brt,
      r.nivel.toFixed(2),
      r.chuva_1h.toFixed(1),
      r.chuva_24h.toFixed(1),
      r.chuva_30d.toFixed(1),
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rio-jundia-telemetria.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadFilteredHistCsv = () => {
    const headers = ['Data', 'Horas_Chuva', 'Media_mm', 'Maior_mm', 'Estacao_Maior', 'Vento_Max_Sust_kmh', 'Rajada_Max_kmh', 'Sistema_Atuante'];
    const rows = filteredHistDaily.map((d) => [
      d.data_br,
      d.horas_com_chuva,
      Number(d.chuva_total_media_mm ?? 0).toFixed(1),
      Number(d.chuva_maior_estacao_mm ?? 0).toFixed(1),
      `"${d.chuva_maior_estacao_nome || 'Rede Municipal'}"`,
      d.vento_vel_max_kmh?.toFixed(1) ?? '',
      d.vento_rajada_max_kmh?.toFixed(1) ?? '',
      `"${d.sistema_atuante_dia || ''}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'historico-filtrado-rio-das-ostras.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasPanoramaQueryOverride = useMemo(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      return Boolean(p.get('start') || p.get('end'));
    } catch {
      return false;
    }
  }, []);
  const [panoramaPreset, setPanoramaPreset] = useState<string>('mes_atual');
  const [panoramaStart, setPanoramaStart] = useState<string>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const s = p.get('start');
      if (s && /^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    } catch {}
    return '2026-12-01';
  });
  const [panoramaEnd, setPanoramaEnd] = useState<string>(() => {
    try {
      const p = new URLSearchParams(window.location.search);
      const e = p.get('end');
      if (e && /^\d{4}-\d{2}-\d{2}$/.test(e)) return e;
    } catch {}
    return '2026-12-31';
  });
  const [panoramaAutoSynced, setPanoramaAutoSynced] = useState<boolean>(false);
  const [panoramaVideoPlaying, setPanoramaVideoPlaying] = useState<boolean>(false);

  useEffect(() => {
    if (!panoramaVideoPlaying) return;
    const stepMs = REELS_SLIDE_DURATIONS_MS[panoramaSlideIdx] ?? 6500;
    const timer = window.setTimeout(() => {
      setPanoramaSlideIdx((idx) => (idx + 1) % 6);
    }, stepMs);
    return () => window.clearTimeout(timer);
  }, [panoramaVideoPlaying, panoramaSlideIdx]);

  const mensalOutubro = historico?.resumo_mensal?.find((m) => m.ano_mes === '2026-10') || historico?.resumo_mensal?.[0];
  const mensalNovembro = historico?.resumo_mensal?.find((m) => m.ano_mes === '2026-11');
  const availablePanoramaMonths = useMemo(() => {
    const mNames = [
      '', 'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
      'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
    ];
    const map = new Map<string, { ym: string; name: string; label: string; minIso: string; maxIso: string; dayCount: number }>();
    for (const d of historico?.resumo_diario ?? []) {
      const iso = d?.data_iso;
      if (!iso || iso.length < 10) continue;
      const ym = iso.slice(0, 7);
      const cur = map.get(ym);
      if (!cur) {
        const [yy, mm] = ym.split('-').map(Number);
        const mName = mNames[mm || 1] || ym;
        map.set(ym, {
          ym,
          name: mName,
          label: `${mName} / ${yy}`,
          minIso: iso,
          maxIso: iso,
          dayCount: Number(iso.slice(8, 10)) || 1,
        });
      } else {
        if (iso < cur.minIso) cur.minIso = iso;
        if (iso > cur.maxIso) {
          cur.maxIso = iso;
          cur.dayCount = Math.max(cur.dayCount, Number(iso.slice(8, 10)) || cur.dayCount);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.ym.localeCompare(b.ym));
  }, [historico]);

  useEffect(() => {
    if (hasPanoramaQueryOverride || panoramaAutoSynced || availablePanoramaMonths.length === 0) return;
    const latestMonth = availablePanoramaMonths[availablePanoramaMonths.length - 1];
    if (latestMonth) {
      setPanoramaStart(latestMonth.minIso);
      setPanoramaEnd(latestMonth.maxIso);
      setPanoramaAutoSynced(true);
    }
  }, [availablePanoramaMonths, hasPanoramaQueryOverride, panoramaAutoSynced]);

  const activePanoramaMonth = useMemo(() => {
    const ym = panoramaStart.slice(0, 7);
    const found = availablePanoramaMonths.find((m) => m.ym === ym);
    if (found) return found;
    return (
      availablePanoramaMonths[availablePanoramaMonths.length - 1] || {
        ym: '2026-12',
        name: 'Dezembro',
        label: 'Dezembro / 2026',
        minIso: '2026-12-01',
        maxIso: '2026-12-31',
        dayCount: 31,
      }
    );
  }, [availablePanoramaMonths, panoramaStart]);

  const bannerMes = mensalNovembro || mensalOutubro;

  const panoramaData = useMemo(() => {
    const diarios = historico?.resumo_diario || [];
    if (diarios.length === 0) return null;

    const start = panoramaStart <= panoramaEnd ? panoramaStart : panoramaEnd;
    const end = panoramaStart <= panoramaEnd ? panoramaEnd : panoramaStart;

    const filtered = diarios.filter((d) => d.data_iso >= start && d.data_iso <= end);
    if (filtered.length === 0) return null;

    const totalDias = filtered.length;
    const diasComChuva = filtered.filter(
      (d) => (d.chuva_total_media_mm ?? d.media_mm ?? 0) > 0.05 || (d.horas_com_chuva ?? 0) > 0
    ).length;

    // Station totals
    const stationTotals: Record<
      string,
      {
        nome: string;
        chuva_mm: number;
        rajada_max_kmh: number;
        dias_chuva: number;
        active_days: number;
        dia_mais_chuvoso_mm: number;
        dia_mais_chuvoso_iso: string | null;
        dia_mais_chuvoso_label: string | null;
      }
    > = {};
    filtered.forEach((d) => {
      const ests = d.estacoes_totais_dia || {};
      const dtParts = String(d.data_iso || '').split('-');
      const dayLabel = dtParts.length === 3 ? `${dtParts[2]}/${dtParts[1]}` : d.data_br || d.data_iso;
      Object.entries(ests).forEach(([code, info]) => {
        if (!stationTotals[code]) {
          stationTotals[code] = {
            nome: info.nome || code,
            chuva_mm: 0,
            rajada_max_kmh: 0,
            dias_chuva: 0,
            active_days: 0,
            dia_mais_chuvoso_mm: 0,
            dia_mais_chuvoso_iso: null,
            dia_mais_chuvoso_label: null,
          };
        }
        const dayRain = Number(info.chuva_mm || 0);
        const dayGust = Number(info.rajada_max_kmh || 0);
        const dayWind = Number(info.vento_max_kmh || 0);
        if (info.ativa !== false || dayRain > 0 || dayGust > 0 || dayWind > 0) {
          stationTotals[code].active_days += 1;
        }
        stationTotals[code].chuva_mm += dayRain;
        if (dayRain > 0.05) {
          stationTotals[code].dias_chuva += 1;
        }
        if (dayRain > stationTotals[code].dia_mais_chuvoso_mm) {
          stationTotals[code].dia_mais_chuvoso_mm = dayRain;
          stationTotals[code].dia_mais_chuvoso_iso = d.data_iso;
          stationTotals[code].dia_mais_chuvoso_label = dayLabel;
        }
        if (dayGust > stationTotals[code].rajada_max_kmh) {
          stationTotals[code].rajada_max_kmh = dayGust;
        }
      });
    });

    const mediaMunicipal = filtered.reduce(
      (acc, d) => acc + (d.chuva_total_media_mm ?? d.media_mm ?? 0),
      0
    );

    const allStationsArr = Object.entries(stationTotals).map(([code, data]) => ({ code, ...data }));
    const activeStationsArr = allStationsArr.filter((s) => s.active_days > 0);
    const sortedStations = (activeStationsArr.length > 0 ? activeStationsArr : allStationsArr)
      .sort((a, b) => b.chuva_mm - a.chuva_mm);

    const maiorEstacao = sortedStations[0] || {
      nome: 'Rede Municipal',
      chuva_mm: 0,
      code: 'NONE',
    };

    let maxGust = 0;
    let gustInfo = '';
    let minTemp = 999;
    let maxTemp = -999;
    const sistemasSet = new Set<string>();

    filtered.forEach((d) => {
      const g = d.vento_rajada_max_kmh || 0;
      if (g > maxGust) {
        maxGust = g;
        gustInfo = `${g.toFixed(1)} km/h em ${d.data_br || d.data_iso}${
          d.vento_rajada_max_horario ? ` às ${d.vento_rajada_max_horario}` : ''
        }${d.vento_rajada_max_estacao ? ` (${d.vento_rajada_max_estacao})` : ''}`;
      }
      if (d.temp_min_c !== undefined && d.temp_min_c !== null && d.temp_min_c < minTemp) {
        minTemp = d.temp_min_c;
      }
      if (d.temp_max_c !== undefined && d.temp_max_c !== null && d.temp_max_c > maxTemp) {
        maxTemp = d.temp_max_c;
      }
      if (d.categoria_sistema) sistemasSet.add(d.categoria_sistema);
      else if (d.sistema_atuante_dia) sistemasSet.add(d.sistema_atuante_dia);
    });

    const startParts = start.split('-');
    const endParts = end.split('-');
    const monthNames = [
      '',
      'Janeiro',
      'Fevereiro',
      'Março',
      'Abril',
      'Maio',
      'Junho',
      'Julho',
      'Agosto',
      'Setembro',
      'Outubro',
      'Novembro',
      'Dezembro',
    ];

    let labelPeriodo = '';
    if (start === end) {
      labelPeriodo = `${startParts[2]}/${startParts[1]}/${startParts[0]} (Dia Único)`;
    } else if (startParts[1] === endParts[1] && startParts[0] === endParts[0]) {
      const mName = monthNames[parseInt(startParts[1], 10)];
      labelPeriodo = `${startParts[2]} a ${endParts[2]} de ${mName}/${startParts[0]}`;
    } else {
      labelPeriodo = `${startParts[2]}/${startParts[1]} a ${endParts[2]}/${endParts[1]}/${endParts[0]}`;
    }

    const isOutubroFull = start === '2026-10-01' && end === '2026-10-31';

    return {
      start,
      end,
      labelPeriodo,
      totalDias,
      diasComChuva,
      mediaMunicipal: Number(mediaMunicipal.toFixed(1)),
      maiorEstacaoNome: maiorEstacao.nome,
      maiorEstacaoChuva: Number(maiorEstacao.chuva_mm.toFixed(1)),
      rankingEstacoes: sortedStations,
      maxGust: Number(maxGust.toFixed(1)),
      gustInfo,
      minTemp: minTemp !== 999 ? Number(minTemp.toFixed(1)) : null,
      maxTemp: maxTemp !== -999 ? Number(maxTemp.toFixed(1)) : null,
      sistemas: Array.from(sistemasSet),
      diasDetalhados: filtered,
      isOutubroFull,
    };
  }, [historico, panoramaStart, panoramaEnd]);

  const panoramaCaption = useMemo(() => {
    if (!panoramaData) return 'PANORAMA CLIMÁTICO • RIO DAS OSTRAS';
    const lines = [
      `PANORAMA CLIMÁTICO • RIO DAS OSTRAS`,
      `📅 Período: ${panoramaData.labelPeriodo.toUpperCase()}`,
      ``,
      `🌧️ Média municipal de chuva: ${panoramaData.mediaMunicipal.toFixed(1)} mm`,
      `☔ Dias com registro de chuva: ${panoramaData.diasComChuva} de ${panoramaData.totalDias} dias (${((panoramaData.diasComChuva / panoramaData.totalDias) * 100).toFixed(0)}% do período)`,
      `🏆 Maior acumulado na rede: ${panoramaData.maiorEstacaoChuva.toFixed(1)} mm em ${panoramaData.maiorEstacaoNome}`,
      ``,
      `📊 Ranking por Estação Pluviométrica:`,
      ...panoramaData.rankingEstacoes.map(
        (s, i) =>
          ` ${i + 1}. ${s.nome}: ${s.chuva_mm.toFixed(1)} mm (${s.dias_chuva} de ${panoramaData.totalDias} dias com chuva${
            s.dia_mais_chuvoso_mm > 0 && s.dia_mais_chuvoso_label
              ? `; +chuvoso ${s.dia_mais_chuvoso_label}: ${s.dia_mais_chuvoso_mm.toFixed(1)} mm`
              : ''
          })`
      ),
      ``,
      panoramaData.maxGust > 0
        ? `💨 Vento Máximo / Rajada: ${panoramaData.gustInfo}`
        : '',
      panoramaData.minTemp && panoramaData.maxTemp
        ? `🌡️ Extremos Térmicos: Mínima de ${panoramaData.minTemp.toFixed(1)}°C e Máxima de ${panoramaData.maxTemp.toFixed(1)}°C`
        : '',
      panoramaData.sistemas.length > 0
        ? `⛅ Sistemas Meteorológicos Atuantes: ${panoramaData.sistemas.join('; ')}`
        : '',
      ``,
      `Acompanhe a cobertura oficial completa em tempo real: @tempoemriodasostras`,
      `#RioDasOstras #Meteorologia #Chuva #PrevisaoDoTempo #DefesaCivil #Clima`
    ].filter(Boolean);
    return lines.join('\n');
  }, [panoramaData]);

  const handleCopyCaption = async () => {
    try {
      await navigator.clipboard.writeText(panoramaCaption);
      setCopiedCaption(true);
      setTimeout(() => setCopiedCaption(false), 2000);
    } catch {
      setCopiedCaption(false);
    }
  };

  const handleDownloadPanoramaVideo = async () => {
    if (!panoramaData || exportingPanoramaMode) return;
    setExportingPanoramaMode('video');
    setPanoramaExportProgress('');
    try {
      await exportPanoramaReelsVideo(panoramaData, SITE_BASE, (pct) =>
        setPanoramaExportProgress(`${pct}%`)
      );
    } catch (err) {
      console.error('Erro ao exportar video Reels:', err);
      try {
        await exportPanoramaSlidePng(panoramaData, 0, 'stories', SITE_BASE);
      } catch {}
    } finally {
      setExportingPanoramaMode(null);
      setPanoramaExportProgress('');
    }
  };

  const handleDownloadPanoramaSlide = async (fmt: 'feed' | 'stories') => {
    if (!panoramaData || exportingPanoramaMode) return;
    setExportingPanoramaMode('slide');
    setPanoramaExportProgress('');
    try {
      await exportPanoramaSlidePng(panoramaData, panoramaSlideIdx, fmt, SITE_BASE);
    } catch (err) {
      console.error('Erro ao baixar lamina PNG:', err);
    } finally {
      setExportingPanoramaMode(null);
      setPanoramaExportProgress('');
    }
  };

  const handleDownloadAllPanoramaSlides = async (fmt: 'feed' | 'stories') => {
    if (!panoramaData || exportingPanoramaMode) return;
    setExportingPanoramaMode('all');
    setPanoramaExportProgress(`1/${PANORAMA_SLIDES.length}`);
    try {
      await exportAllPanoramaSlidesPng(panoramaData, fmt, SITE_BASE, (cur, tot) =>
        setPanoramaExportProgress(`${cur}/${tot}`)
      );
    } catch (err) {
      console.error('Erro ao baixar todas as laminas:', err);
    } finally {
      setExportingPanoramaMode(null);
      setPanoramaExportProgress('');
    }
  };

  const handleDownloadPanoramaCaption = () => {
    if (!panoramaData) return;
    exportPanoramaCaptionTxt(panoramaCaption, panoramaData);
  };

  const handleDownloadPanoramaRanking = async () => {
    if (!panoramaData || exportingPanoramaMode) return;
    setExportingPanoramaMode('ranking');
    try {
      const isDark =
        typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
      await exportPanoramaRankingCard4kPng(panoramaData, isDark);
    } catch (err) {
      console.error('Erro ao baixar imagem 4K do ranking:', err);
    } finally {
      setExportingPanoramaMode(null);
    }
  };

  const rj = acumulados?.estacao_rio_jundia;
  const cemadenRj = boletimMeta?.cemaden_riscos?.cemaden_rj_tempo_real;

  const activeTabItem = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  const todayBrtIso = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(nowClockMs));

  // Derived real-time Tempo Agora telemetry — Única Fonte de Verdade validada
  const hojeResumoIdx = (() => {
    const arr = boletimMeta?.dias_resumo || [];
    const idx = arr.findIndex((d) => d.data_iso === todayBrtIso);
    return idx >= 0 ? idx : 0;
  })();
  const hojeDiaResumo = boletimMeta?.dias_resumo?.[hojeResumoIdx];
  const hojeInspecao =
    boletimMeta?.inspecao_minuciosa_tempo_severo?.dias_inspecionados?.[hojeResumoIdx] ||
    boletimMeta?.inspecao_minuciosa_tempo_severo?.hoje_inspecao;
  const liveStationTemp = acumulados?.estacoes?.find(
    (s) => s.online !== false && s.temp_atual !== undefined && s.temp_atual !== null
  );
  const currentTempVal = liveStationTemp?.temp_atual ?? openMeteo?.current?.temperature_2m;
  // Unificado na estação + modelo: evita 27 °C vs 25.3 °C vs 29.2 °C conflitantes entre Hero e Calor
  const liveHeatForTruth = useMemo(
    () =>
      recomputeLiveHeatIndices({
        baseHeat: heatIndices,
        acumulados,
        openMeteo,
        boletimMeta,
      }),
    [heatIndices, acumulados, openMeteo, boletimMeta]
  );
  const currentSensacaoVal =
    liveHeatForTruth?.agora?.sensacao_rede_c ??
    liveStationTemp?.sensacao_atual ??
    openMeteo?.current?.apparent_temperature ??
    currentTempVal;
  const currentHumVal = liveStationTemp?.umidade_atual ?? openMeteo?.current?.relative_humidity_2m;
  const liveWindStation = selectLiveWindStation(acumulados?.estacoes);
  const currentWindVal = liveWindStation?.vento_atual ?? openMeteo?.current?.wind_speed_10m ?? liveStationTemp?.vento_atual;
  const currentGustVal = liveWindStation?.rajada_atual ?? openMeteo?.current?.wind_gusts_10m ?? liveStationTemp?.rajada_atual;
  const currentWindDirLabel =
    liveWindStation?.vento_dir_cardinal ||
    (openMeteo?.current ? degToCompass(openMeteo.current.wind_direction_10m) : '');
  const currentPressVal = openMeteo?.current?.surface_pressure;

  const uvVal = acumulados?.uv_tempo_real?.uv ?? 0;
  const uvLabel =
    uvVal >= 11 ? 'Extremo' : uvVal >= 8 ? 'Muito Alto' : uvVal >= 6 ? 'Alto' : uvVal >= 3 ? 'Moderado' : 'Baixo';

  const humStatusLabel =
    currentHumVal !== undefined && currentHumVal !== null
      ? currentHumVal >= 80
        ? 'Ar Muito Úmido (≥ 80%)'
        : currentHumVal <= 55
          ? 'Ar Mais Seco (≤ 55%)'
          : 'Umidade Confortável (56% a 79%)'
      : 'Atualizando medição...';

  const pressStatusLabel =
    currentPressVal !== undefined
      ? currentPressVal >= 1016
        ? 'Alta Pressão • Estável'
        : currentPressVal <= 1011
          ? 'Baixa Pressão'
          : 'Pressão Estável'
      : 'Monitoramento contínuo';

  const parseInmetAvisoRangeBrt = (av: InmetAviso & Record<string, any>) => {
    const normalizeIso = (dStr?: string) => {
      if (!dStr) return '';
      const raw = String(dStr).split('T')[0].split(' ')[0].trim();
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
      if (/^\d{2}\/\d{2}\/\d{4}$/.test(raw)) {
        const [dd, mm, yy] = raw.split('/');
        return `${yy}-${mm}-${dd}`;
      }
      return '';
    };
    const extractHm = (rawFull?: string, hOnly?: string, fallback = '00:00') => {
      const cand = String(hOnly || (rawFull && String(rawFull).includes(' ') ? String(rawFull).split(' ')[1] : '') || fallback)
        .replace('h', '')
        .trim();
      const m = cand.match(/^(\d{1,2}):(\d{2})/);
      if (!m) return fallback;
      return `${m[1].padStart(2, '0')}:${m[2]}`;
    };
    const iniIso = normalizeIso(av.inicio || av.data_inicio);
    const fimIso = normalizeIso(av.fim || av.data_fim) || iniIso;
    const iniHm = extractHm(av.inicio, av.hora_inicio, '00:00');
    const fimHm = extractHm(av.fim, av.hora_fim, '23:59');
    const startMs = iniIso ? Date.parse(`${iniIso}T${iniHm}:00-03:00`) : Number.NaN;
    const endMs = fimIso ? Date.parse(`${fimIso}T${fimHm}:59-03:00`) : Number.NaN;
    return { iniIso, fimIso, iniHm, fimHm, startMs, endMs };
  };

  // todayBrtIso unificado acima

  const inmetAvisosNaoExpirados = useMemo(() => {
    const nowMs = Date.now();
    const dedup = new Map<string, InmetAviso>();
    for (const av of inmetAvisos) {
      const { fimIso, endMs } = parseInmetAvisoRangeBrt(av as any);
      if (!Number.isNaN(endMs) && endMs < nowMs) continue;
      const key = [
        (av as any).eh_direto_ostras === true ? '1' : '0',
        String(av.descricao || '').trim().toLowerCase(),
        String(av.severidade || '').trim().toLowerCase(),
        fimIso || '',
      ].join('|');
      const prev = dedup.get(key);
      if (!prev || (Number(av.id) || 0) > (Number(prev.id) || 0)) {
        dedup.set(key, av);
      }
    }
    return Array.from(dedup.values());
  }, [inmetAvisos]);

  // Aba de Alertas exibe exclusivamente alertas emitidos/vigentes para o dia atual (sem repetir avisos futuros ou reedições)
  const inmetAvisosDoDia = useMemo(() => {
    const nowMs = Date.now();
    return inmetAvisosNaoExpirados.filter((av) => {
      const { iniIso, fimIso, startMs, endMs } = parseInmetAvisoRangeBrt(av as any);
      if (!Number.isNaN(endMs) && endMs < nowMs) return false;
      if (iniIso && iniIso > todayBrtIso) return false;
      if (fimIso && fimIso < todayBrtIso) return false;
      if (!Number.isNaN(startMs)) {
        return startMs <= nowMs || iniIso === todayBrtIso;
      }
      return !iniIso || iniIso === todayBrtIso;
    });
  }, [inmetAvisosNaoExpirados, todayBrtIso]);

  const inmetOstrasVigentesHoje = useMemo(
    () => inmetAvisosDoDia.filter((av) => (av as any).eh_direto_ostras === true),
    [inmetAvisosDoDia]
  );

  const inmetAvisosFuturos = useMemo(
    () =>
      inmetAvisosNaoExpirados
        .filter((av) => {
          const { iniIso } = parseInmetAvisoRangeBrt(av as any);
          return Boolean(iniIso && iniIso > todayBrtIso);
        })
        .slice()
        .sort((a, b) => {
          const rA = parseInmetAvisoRangeBrt(a as any);
          const rB = parseInmetAvisoRangeBrt(b as any);
          const sA = Number.isNaN(rA.startMs) ? 0 : rA.startMs;
          const sB = Number.isNaN(rB.startMs) ? 0 : rB.startMs;
          if (sA !== sB) return sA - sB;
          const oA = (a as any).eh_direto_ostras === true ? 1 : 0;
          const oB = (b as any).eh_direto_ostras === true ? 1 : 0;
          if (oA !== oB) return oB - oA;
          return (Number(a.id) || 0) - (Number(b.id) || 0);
        }),
    [inmetAvisosNaoExpirados, todayBrtIso]
  );

  const inmetAvisosFuturosOstras = useMemo(
    () => inmetAvisosFuturos.filter((av) => (av as any).eh_direto_ostras === true),
    [inmetAvisosFuturos]
  );

  const inmetOstrasAtivoAgora = useMemo(() => {
    const nowMs = Date.now();
    return inmetOstrasVigentesHoje.some((av) => {
      const { startMs } = parseInmetAvisoRangeBrt(av as any);
      return Number.isNaN(startMs) || startMs <= nowMs;
    });
  }, [inmetOstrasVigentesHoje]);

  const { marinhaListaAtiva, marinhaListaFuturos } = useMemo<{
    marinhaListaAtiva: MarinhaAvisoItem[];
    marinhaListaFuturos: MarinhaAvisoItem[];
  }>(() => {
    if (!marinhaAvisos) return { marinhaListaAtiva: [], marinhaListaFuturos: [] };
    const baseList: MarinhaAvisoItem[] =
      marinhaAvisos.todos_avisos && marinhaAvisos.todos_avisos.length > 0
        ? marinhaAvisos.todos_avisos
        : marinhaAvisos.avisos_ativos || [];
    const nowMs = Date.now();
    const fmtIso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const dedup = new Map<string, MarinhaAvisoItem>();
    for (const av of baseList) {
      if (av.fim_utc) {
        const endMs = Date.parse(av.fim_utc);
        if (!Number.isNaN(endMs) && endMs <= nowMs) continue;
      }
      const key = `${av.numero || ''}|${av.tipo || ''}`;
      const prev = dedup.get(key);
      if (!prev || (av.eh_area_delta !== false && prev.eh_area_delta === false)) {
        dedup.set(key, av);
      }
    }
    const doDia: MarinhaAvisoItem[] = [];
    const futuros: MarinhaAvisoItem[] = [];
    for (const av of dedup.values()) {
      let isFuturo = false;
      if (av.inicio_utc) {
        const iniMs = Date.parse(av.inicio_utc);
        if (!Number.isNaN(iniMs) && iniMs > nowMs) {
          const iniBrt = fmtIso.format(new Date(iniMs));
          if (iniBrt > todayBrtIso) isFuturo = true;
        }
      }
      if (isFuturo) futuros.push(av);
      else doDia.push(av);
    }
    const byIniAsc = (a: MarinhaAvisoItem, b: MarinhaAvisoItem) => {
      const dA = a.eh_area_delta !== false ? 1 : 0;
      const dB = b.eh_area_delta !== false ? 1 : 0;
      if (dA !== dB) return dB - dA;
      const msA = a.inicio_utc ? Date.parse(a.inicio_utc) : 0;
      const msB = b.inicio_utc ? Date.parse(b.inicio_utc) : 0;
      return (Number.isNaN(msA) ? 0 : msA) - (Number.isNaN(msB) ? 0 : msB);
    };
    doDia.sort(byIniAsc);
    futuros.sort(byIniAsc);
    return { marinhaListaAtiva: doDia, marinhaListaFuturos: futuros };
  }, [marinhaAvisos, todayBrtIso]);

  const marinhaDeltaAtivos = useMemo(
    () => marinhaListaAtiva.filter((av) => av.eh_area_delta !== false),
    [marinhaListaAtiva]
  );

  const marinhaDeltaFuturos = useMemo(
    () => marinhaListaFuturos.filter((av) => av.eh_area_delta !== false),
    [marinhaListaFuturos]
  );

  const marinhaDeltaVigentesAgora = useMemo(() => {
    const nowMs = Date.now();
    return marinhaDeltaAtivos.filter((av) => {
      if (!av.inicio_utc) return av.status_vigencia !== 'Programado';
      const iniMs = Date.parse(av.inicio_utc);
      return Number.isNaN(iniMs) || nowMs >= iniMs;
    });
  }, [marinhaDeltaAtivos]);

  const hasMarinhaDeltaAtivo = Boolean(
    marinhaDeltaVigentesAgora.length > 0 ||
      (!marinhaAvisos?.todos_avisos?.length &&
        marinhaAvisos?.aviso_ativo &&
        (!marinhaAvisos.inicio_utc || Date.parse(marinhaAvisos.inicio_utc) <= Date.now()) &&
        (!marinhaAvisos.fim_utc || Date.parse(marinhaAvisos.fim_utc) > Date.now()))
  );

  const marHojeOrla = useMemo(() => {
    const baseRow =
      orla?.praias_condicoes?.find((p) => /costazul/i.test(p.nome)) ||
      orla?.praias_condicoes?.[0];
    const oceanicaResumo = orla?.resumo_dias?.d0?.oceanicas_ondas;
    const baseDay = baseRow?.dias?.d0;
    if (!baseDay && !oceanicaResumo) return undefined;
    return {
      ...baseDay,
      ondas: oceanicaResumo || baseDay?.ondas || orla?.mar_ondas || '—',
      estado: baseDay?.estado || orla?.status_geral || 'Moderado',
    };
  }, [orla]);
  const hasAlertaVigenteHoje = inmetOstrasVigentesHoje.length > 0 || hasMarinhaDeltaAtivo;
  const heroAlertStatus = (() => {
    if (inmetOstrasVigentesHoje.length > 0 && hasMarinhaDeltaAtivo) {
      return 'Alertas Oficiais (INMET & Marinha)';
    }
    if (inmetOstrasVigentesHoje.length > 0) {
      if (inmetOstrasAtivoAgora) return 'Alerta Oficial Vigente Hoje';
      const firstHm = parseInmetAvisoRangeBrt(inmetOstrasVigentesHoje[0] as any).iniHm;
      return `Alerta Hoje a partir das ${firstHm}h`;
    }
    if (hasMarinhaDeltaAtivo) {
      return 'Avisos da Marinha Ativos';
    }
    if (marinhaDeltaAtivos.length > 0) {
      const iniBr = marinhaDeltaAtivos[0]?.inicio_br?.replace(' às ', ' ') || 'hoje';
      return `Aviso da Marinha Hoje (${iniBr})`;
    }
    if (inmetAvisosFuturosOstras.length > 0 || marinhaDeltaFuturos.length > 0) {
      return 'Alertas Programados p/ Próx. Dias';
    }
    return 'Normalidade Operacional';
  })();

  const liveHeat = liveHeatForTruth;

  const liveWindRose = useMemo(
    () => recomputeLiveWindRose(windRoseData, acumulados, openMeteo),
    [windRoseData, acumulados, openMeteo]
  );

  const windGustMaxHoje = useMemo(() => {
    const vals = (liveWindRose?.estacoes || [])
      .map((st) => st.rajada_max_hoje_kmh ?? st.rajada_atual_kmh ?? 0)
      .filter((v) => Number.isFinite(v));
    return vals.length ? Math.max(...vals) : 0;
  }, [liveWindRose]);

  const todayDateFull = useMemo(() => {
    const raw = new Intl.DateTimeFormat('pt-BR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Sao_Paulo',
    }).format(new Date(nowClockMs));
    return raw.charAt(0).toUpperCase() + raw.slice(1);
  }, [nowClockMs]);

  const pageFreshness = useMemo(() => {
    const candRaw = acumulados?.atualizacao || boletimMeta?.emissao_iso || boletimMeta?.emissao || '';
    const refMs = parseAnyBrtTimestampMs(candRaw);
    const shortClock = refMs
      ? new Intl.DateTimeFormat('pt-BR', {
          day: '2-digit',
          month: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          timeZone: 'America/Sao_Paulo',
        }).format(new Date(refMs))
      : '';
    const fresh = formatSourceFreshness(candRaw, 'Rede Estações + APIs Oficiais', nowClockMs);
    return { ...fresh, shortClock };
  }, [acumulados?.atualizacao, boletimMeta?.emissao_iso, boletimMeta?.emissao, nowClockMs]);

  const cartasFreshness = useMemo(
    () =>
      formatSourceFreshness(
        marinhaAvisos?.cartas_sinoticas_resumo?.carta_atual_emitida_utc || marinhaAvisos?.cartas_sinoticas?.[0]?.emitida_em_utc,
        'Marinha CHM (00HMG / 12HMG)',
        nowClockMs
      ),
    [marinhaAvisos?.cartas_sinoticas_resumo?.carta_atual_emitida_utc, marinhaAvisos?.cartas_sinoticas, nowClockMs]
  );
  const cartasStale = Boolean(
    marinhaAvisos?.cartas_sinoticas_resumo?.desatualizada ||
      (cartasFreshness.ageHours > 20 && Boolean(marinhaAvisos?.cartas_sinoticas?.[0]?.emitida_em_utc))
  );
  const cartasCFBlocked = Boolean(marinhaAvisos?.cartas_sinoticas_resumo?.portal_bloqueado_cloudflare);

  const rioFreshness = useMemo(
    () => formatSourceFreshness(rj?.ultima_leitura, 'INEA Alerta de Cheias (2241036)', nowClockMs),
    [rj?.ultima_leitura, nowClockMs]
  );

  const balnearFreshness = useMemo(
    () => formatSourceFreshness(balneabilidade?.data_coleta_iso || balneabilidade?.data_amostragem, 'INEA Balneabilidade (CONAMA 274)', nowClockMs),
    [balneabilidade?.data_coleta_iso, balneabilidade?.data_amostragem, nowClockMs]
  );

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-[#F7F8FA] text-[#14213D] dark:bg-[#05080F] dark:text-white transition-colors duration-200">
      {/* Top Bar: 3 zones (Logo | Live Sync Status | Actions) */}
      <header
        className="sticky top-0 z-40 bg-white/95 dark:bg-[#14213D]/95 backdrop-blur-sm border-b border-[#E5E5E5] dark:border-[#233354]"
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingRight: 'env(safe-area-inset-right, 0px)',
        }}
      >
        <div className="max-w-[1440px] mx-auto px-3 sm:px-8 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <button
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="lg:hidden p-1.5 sm:p-2 rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] cursor-pointer"
              aria-label="Alternar menu de abas vertical"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
            <button
              onClick={() => {
                setActiveTab('previsao');
                setSubForTab('previsao', 'tempo-agora');
              }}
              className="flex items-center shrink-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8244]"
              aria-label="Início Tempo em Rio das Ostras"
            >
              <img
                src={isDark ? LOGO_DARK : LOGO_LIGHT}
                alt="TEMPO em Rio das Ostras"
                className="h-8 sm:h-11 w-auto object-contain rounded"
              />
            </button>
          </div>

          <div className="hidden md:flex items-center gap-2 text-xs text-slate-600 dark:text-[#E5E5E5]/75 truncate">
            <span className="font-medium text-[#14213D] dark:text-white truncate">
              Portal Integrado de Meteorologia, Alerta Hidrológico & Marítimo
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono whitespace-nowrap" title={pageFreshness.text}>
              {acumulados
                ? `Sync ${pageFreshness.dateLabel} BRT (${pageFreshness.ageLabel})`
                : 'Atualizando dados...'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => fetchAll(true)}
              disabled={syncing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244]/70 transition-colors cursor-pointer whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Atualizar</span>
            </button>
            {!isAppInstalled && (
              <button
                onClick={() => setShowInstallModal(true)}
                className="inline-flex items-center gap-1 px-2 sm:px-3 py-1.5 text-xs font-bold rounded-lg bg-[#FF8244] hover:bg-[#e0682a] text-[#000000] shadow-sm transition-all cursor-pointer whitespace-nowrap"
                title="Baixar Aplicativo no Celular"
              >
                <Download className="w-3.5 h-3.5 text-[#000000]" />
                <span className="hidden sm:inline">Baixar App</span>
                <span className="sm:hidden text-[11px]">App</span>
              </button>
            )}
            <button
              onClick={() => setIsDark((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244]/70 transition-colors cursor-pointer whitespace-nowrap"
              aria-label="Alternar tema"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-[#FF8244]" /> : <Moon className="w-3.5 h-3.5 text-[#14213D]" />}
              <span className="hidden sm:inline">{isDark ? 'Tema Claro' : 'Tema Escuro'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Shell: Left Vertical Tabs Rail + Main Content */}
      <div
        className="flex-1 max-w-[1440px] w-full min-w-0 mx-auto px-3 sm:px-8 py-4 sm:py-6 lg:py-8 flex flex-col lg:flex-row gap-5 lg:gap-8 items-start"
        style={{
          paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 2rem)',
          paddingLeft: 'max(env(safe-area-inset-left, 0px), 0.75rem)',
          paddingRight: 'max(env(safe-area-inset-right, 0px), 0.75rem)',
        }}
      >
        {/* Banner de Baixar Aplicativo Mobile (Destacado no Topo) */}
        {!isAppInstalled && (
          <div className="w-full lg:hidden p-3.5 rounded-xl bg-gradient-to-r from-[#14213D] to-[#1E293B] border-2 border-[#FF8244] shadow-lg flex items-center justify-between gap-3 text-white">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-[#FF8244] text-[#000000] flex items-center justify-center shrink-0 shadow-md">
                <Download className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <span>Aplicativo para Celular</span>
                  <span className="px-1.5 py-0.5 rounded bg-[#FF8244] text-[#000000] text-[9px] font-mono font-black uppercase">Grátis</span>
                </div>
                <div className="text-[11px] text-[#E5E5E5]/80 truncate">
                  Instale na sua tela de início sem barra do navegador
                </div>
              </div>
            </div>
            <button
              onClick={() => setShowInstallModal(true)}
              className="px-3.5 py-2 rounded-lg bg-[#FF8244] hover:bg-[#e0682a] text-[#000000] text-xs font-extrabold cursor-pointer whitespace-nowrap shadow-md flex items-center gap-1.5 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar App</span>
            </button>
          </div>
        )}

        {/* Mobile Active Tab Bar */}
        <div className="w-full lg:hidden flex items-center justify-between gap-2.5 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl px-3.5 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <activeTabItem.icon className="w-4 h-4 text-[#FF8244] shrink-0" />
            <div className="truncate">
              <div className="text-xs font-semibold text-[#14213D] dark:text-white truncate">
                {activeTabItem.label}
              </div>
              <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 truncate">
                {TAB_SUBSECTIONS[activeTab].find((s) => s.id === subSection)?.label}
              </div>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {!isAppInstalled && (
              <button
                onClick={() => setShowInstallModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-bold rounded-lg bg-[#FF8244] text-[#000000] shadow-xs cursor-pointer whitespace-nowrap"
                title="Baixar Aplicativo no Celular"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar App</span>
              </button>
            )}
            <button
              onClick={() => setMobileMenuOpen((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] shrink-0 cursor-pointer"
            >
              {mobileMenuOpen ? 'Ocultar' : 'Mais'}
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${mobileMenuOpen ? 'rotate-180' : ''}`} />
            </button>
          </div>
        </div>

        {/* Mobile Horizontal Subsections Pill Bar (Navegação horizontal rápida de sub-seções) */}
        <div className="w-full max-w-full min-w-0 lg:hidden overflow-x-auto scrollbar-none py-1 -mt-2">
          <div className="flex items-center gap-1.5 min-w-max px-1 pr-10">
            {TAB_SUBSECTIONS[activeTab]?.map((sub) => {
              const isSubActive = subSection === sub.id;
              return (
                <button
                  key={sub.id}
                  onClick={() => {
                    setSubForTab(activeTab, sub.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`px-3 py-1.5 text-xs rounded-full transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    isSubActive
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-bold shadow-xs'
                      : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/75 border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]/50 font-medium'
                  }`}
                >
                  {sub.shortLabel || sub.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Drawer Backdrop */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-30 bg-black/45 backdrop-blur-[1px] lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
        )}

        {/* Vertical Tabs Navigation Sidebar */}
        <aside
          className={`${
            mobileMenuOpen ? 'block relative z-40' : 'hidden'
          } lg:block w-full lg:w-72 xl:w-[19rem] shrink-0 lg:sticky lg:top-[5.25rem] lg:self-start`}
        >
          <nav
            aria-label="Abas principais do portal"
            className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-3.5 space-y-1.5 lg:max-h-[calc(100vh-6.5rem)] lg:overflow-y-auto scrollbar-thin"
          >


            <div className="px-3 pt-1 pb-2 flex items-center justify-between border-b border-[#E5E5E5] dark:border-[#233354]/80">
              <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                Abas do Portal
              </span>
              {acumulados ? (
                <span className="text-[10px] font-mono text-[#FF8244] whitespace-nowrap" title={pageFreshness.text}>
                  {pageFreshness.shortClock || pageFreshness.ageLabel}
                </span>
              ) : (
                <span className="text-[10px] font-mono text-slate-400">Atualizando...</span>
              )}
            </div>

            <div className="space-y-1 pt-1">
              {NAV_ITEMS.map((item) => {
                const isActive = activeTab === item.id;
                const Icon = item.icon;
                const subsections = TAB_SUBSECTIONS[item.id];
                return (
                  <div key={item.id}>
                    <button
                      onClick={() => {
                        setActiveTab(item.id);
                      }}
                      className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-left text-sm transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                          : 'text-slate-700 dark:text-[#E5E5E5]/85 hover:bg-slate-100 dark:hover:bg-[#0B1324]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? 'text-[#FF8244] dark:text-[#000000]' : 'text-slate-400 dark:text-[#E5E5E5]/60'
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                        {item.id === 'alertas' && (inmetOstrasVigentesHoje.length + marinhaDeltaAtivos.length + inmetAvisosFuturosOstras.length + marinhaDeltaFuturos.length > 0) && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                              isActive
                                ? 'bg-white/20 text-white dark:bg-[#000000]/15 dark:text-[#000000]'
                                : 'bg-[#FF8244]/15 text-[#FF8244]'
                            }`}
                          >
                            {inmetOstrasVigentesHoje.length + marinhaDeltaAtivos.length + inmetAvisosFuturosOstras.length + marinhaDeltaFuturos.length}
                          </span>
                        )}
                        {item.id === 'calor' && (liveHeat?.agora?.cor_nivel_num || 1) >= 2 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                              isActive
                                ? 'bg-white/20 text-white dark:bg-[#000000]/15 dark:text-[#000000]'
                                : 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {liveHeat?.agora?.cor_nivel}
                          </span>
                        )}
                        {item.id === 'vento' && (liveWindRose?.rede?.periodos?.hoje?.dir_predominante || '') && liveWindRose?.rede?.periodos?.hoje?.dir_predominante !== 'N/D' && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                              isActive
                                ? 'bg-white/20 text-white dark:bg-[#000000]/15 dark:text-[#000000]'
                                : windGustMaxHoje >= 40
                                  ? 'bg-[#FF8244]/20 text-[#FF8244]'
                                  : 'bg-sky-500/15 text-sky-600 dark:text-sky-300'
                            }`}
                          >
                            {liveWindRose?.rede?.periodos?.hoje?.dir_predominante}
                          </span>
                        )}
                        {item.id === 'imagens' && (imagensDiarias?.cards?.length || 0) > 0 && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                              isActive
                                ? 'bg-white/20 text-white dark:bg-[#000000]/15 dark:text-[#000000]'
                                : 'bg-[#FF8244]/15 text-[#FF8244]'
                            }`}
                          >
                            {imagensDiarias?.cards?.length}
                          </span>
                        )}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                          isActive ? 'rotate-0 opacity-90' : '-rotate-90 opacity-50'
                        }`}
                      />
                    </button>

                    {isActive && (
                      <div className="mt-1.5 mb-2 ml-4 pl-3 border-l border-[#E5E5E5] dark:border-[#233354] space-y-1">
                        {subsections.map((sub) => {
                          const isSubActive = subSection === sub.id;
                          return (
                            <button
                              key={sub.id}
                              onClick={() => {
                                setSubForTab(item.id, sub.id);
                                setMobileMenuOpen(false);
                              }}
                              className={`w-full text-left px-3 py-1.5 rounded-md text-xs transition-colors cursor-pointer ${
                                isSubActive
                                  ? 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] font-semibold'
                                  : 'text-slate-600 dark:text-[#E5E5E5]/70 hover:text-[#14213D] dark:hover:text-white hover:bg-slate-100/70 dark:hover:bg-[#0B1324]/70'
                              }`}
                            >
                              {sub.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </nav>
        </aside>

        {/* Main Content */}
        <main className="flex-1 min-w-0 w-full space-y-8 pb-20 lg:pb-0">
        {/* ================= ABA 1: PREVISÃO & TEMPO ================= */}
        {activeTab === 'previsao' && (
          <div className="space-y-8">
            {showSub('tempo-agora') && (() => {
              const prevDiasArr = (boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia || [];
              const prevHoje =
                prevDiasArr.find((p: any) => p.data_iso === todayBrtIso) ||
                prevDiasArr[0];
              const probHoje = prevHoje?.probabilistico;
              const ineaHoje = boletimMeta?.inea_boletim_hidrometeorologico?.previsao_rh8?.hoje;
              const ineaHojeValido = Boolean(
                ineaHoje?.extraido_pdf &&
                  isIneaBoletimFreshForDate(boletimMeta?.inea_boletim_hidrometeorologico, prevHoje?.data_br || '') &&
                  (!prevHoje?.data_br || ineaHoje.data === prevHoje.data_br)
              );
              const qtdFontes =
                boletimMeta?.analise_precipitacao_multifonte?.fontes_ao_vivo_status?.fontes_respondedoras?.length ||
                probHoje?.qtd_fontes_numericas ||
                9;

              const effGustNow =
                currentGustVal !== undefined && currentGustVal !== null
                  ? Math.max(currentGustVal, currentWindVal ?? 0)
                  : currentWindVal;
              const liveWindPlancon = classifyWindPlancon(currentWindVal, effGustNow);
              const windClock =
                liveWindStation?.ultima_leitura && String(liveWindStation.ultima_leitura).length >= 16
                  ? String(liveWindStation.ultima_leitura).slice(11, 16)
                  : null;
              const gustPeakHoje = liveWindStation?.rajada_max_hoje ?? (windGustMaxHoje > 0 ? windGustMaxHoje : null);
              const currentWindDeg =
                liveWindStation?.vento_dir_graus ?? openMeteo?.current?.wind_direction_10m ?? null;

              const todayIso = getBrtDateTimeLocalBounds().todayDate;
              const rjUrl =
                liveHeat?.clima_saude_ms?.url_rj_ehf ||
                `https://clima.saude.gov.br/rj?data=${todayIso}&modo=ehf`;
              const ehfVal = liveHeat?.clima_saude_ms?.hoje_obs?.ehf ?? liveHeat?.clima_saude_ms?.profile?.ehf;
              const ehfCls =
                liveHeat?.clima_saude_ms?.hoje_obs?.classification ||
                liveHeat?.clima_saude_ms?.profile?.classification ||
                'Normal';

              const rawSub =
                hojeDiaResumo?.subtitulo ||
                (openMeteo?.current
                  ? wmoToPtBr(openMeteo.current.weather_code)
                  : loading
                    ? 'Carregando condição atual...'
                    : 'Monitoramento contínuo em Rio das Ostras');
              const matchParen = rawSub.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
              const mainCond = matchParen ? matchParen[1].trim() : rawSub;
              const alertNote = matchParen ? matchParen[2].trim() : null;

              const raiosObs = (boletimMeta as any)?.atividade_raios;
              const raiosFresh = raiosObs?.captura_utc
                ? Date.now() - Date.parse(raiosObs.captura_utc) <= 45 * 60_000
                : false;
              const liveWmoThunder = [95, 96, 99].includes(Number(openMeteo?.current?.weather_code ?? -1));
              const temRaiosAgora = Boolean((raiosObs?.atividade_ativa && raiosFresh) || liveWmoThunder);
              let raiosTexto = 'Trovoadas com atividade elétrica na região';
              if (raiosObs?.atividade_ativa && raiosFresh) {
                const cnt = Number(raiosObs.raios_25km || 0) > 0 ? Number(raiosObs.raios_25km) : Number(raiosObs.raios_50km || 0);
                const alc = Number(raiosObs.raios_25km || 0) > 0 ? 'perto do município' : 'em raio de 50 km';
                const distStr =
                  raiosObs.dist_min_km !== null && raiosObs.dist_min_km !== undefined
                    ? ` (mais próximo a ${Number(raiosObs.dist_min_km).toFixed(0)} km ${raiosObs.dir_min || ''}`.trimEnd() +
                      (raiosObs.ultimo_raio_brt ? `, ${raiosObs.ultimo_raio_brt})` : ')')
                    : '';
                raiosTexto = `${cnt} descarga${cnt === 1 ? '' : 's'} ${alc}${distStr} · Satélite GOES-19`;
              }

              const todayModels = hojeDiaResumo
                ? buildDailyForecastCardModels(
                    [hojeDiaResumo],
                    (boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia?.slice(0, 1),
                    openMeteo?.daily?.temperature_2m_min?.slice(0, 1),
                    openMeteo?.daily?.temperature_2m_max?.slice(0, 1),
                    formatForecastDayChipMeta,
                    boletimOficial
                  )
                : [];
              const todayModel = todayModels[0];
              const todayHeroIconKind = (() => {
                if (todayModel?.iconKind) return todayModel.iconKind;
                const wmo = Number(openMeteo?.current?.weather_code ?? 3);
                if ([95, 96, 99].includes(wmo)) return 'storm' as const;
                if ([61, 63, 65, 80, 81, 82].includes(wmo)) return 'rain' as const;
                if ([51, 53, 55].includes(wmo)) return 'drizzle' as const;
                if (wmo === 0 || wmo === 1) return 'clear' as const;
                if (wmo === 2) return 'partly-cloudy' as const;
                return 'cloudy' as const;
              })();

              const rainProbHojeUnified = probHoje?.probabilidade_pct ?? prevHoje?.chuva_prob_pct ?? null;
              const nextHoursStrip = hourlyPoints.slice(0, 12).map((pt, idx) => {
                if (idx !== 0) return pt;
                // Única fonte de verdade no slot "Agora": impede divergência 21 °C vs 24 °C e 70% vs 85%
                return {
                  ...pt,
                  temp:
                    currentTempVal !== undefined && currentTempVal !== null
                      ? Number(currentTempVal)
                      : pt.temp,
                  rainProb:
                    rainProbHojeUnified !== null && Number.isFinite(Number(rainProbHojeUnified))
                      ? Math.max(pt.rainProb, Number(rainProbHojeUnified))
                      : pt.rainProb,
                };
              });

              const obsMediaMm = Number(prevHoje?.fontes?.observado_hoje_media_mm ?? 0);
              const obsMaxMm = Number(prevHoje?.fontes?.observado_hoje_max_mm ?? obsMediaMm);
              const consensusDayMm = prevHoje
                ? Number(prevHoje.chuva_media_modelos_mm ?? 0)
                : Number(hojeDiaResumo?.pilares?.chuva?.val?.match(/([\d.,]+)/)?.[1]?.replace(',', '.') ?? 0);
              const restPrevMmRaw =
                prevHoje?.fontes?.restante_previsto_hoje_mm !== undefined &&
                prevHoje?.fontes?.restante_previsto_hoje_mm !== null
                  ? Number(prevHoje.fontes.restante_previsto_hoje_mm)
                  : null;
              // Reconciliação aritmética obrigatória: Já choveu + Restante == Total do dia
              const restPrevMm =
                restPrevMmRaw !== null
                  ? Math.max(0, Math.round((consensusDayMm - obsMediaMm) * 10) / 10)
                  : null;
              const remGlobalModelsMm = prevHoje?.fontes?.restante_modelos_globais_mm;
              const hasModelRainSpread =
                remGlobalModelsMm !== null &&
                remGlobalModelsMm !== undefined &&
                restPrevMm !== null &&
                Math.abs(restPrevMm - Number(remGlobalModelsMm)) >= 0.5;
              const rainBarTotal = Math.max(0.1, consensusDayMm, obsMediaMm + (restPrevMm ?? 0));
              const obsSharePct = Math.min(100, Math.max(0, Math.round((obsMediaMm / rainBarTotal) * 100)));
              const restSharePct =
                restPrevMm !== null && restPrevMm > 0
                  ? Math.min(100 - obsSharePct, Math.max(0, Math.round((restPrevMm / rainBarTotal) * 100)))
                  : Math.max(0, 100 - obsSharePct);

              const jundiaPct = Number(rj?.alerta_maximo_pct ?? 49);
              const jundiaBarColor =
                jundiaPct >= 95
                  ? 'bg-rose-500'
                  : jundiaPct >= 80
                    ? 'bg-[#FF8244]'
                    : jundiaPct >= 70
                      ? 'bg-amber-500'
                      : 'bg-emerald-500';

              const plainOverviewMsg = (() => {
                const rainPart =
                  consensusDayMm >= 25
                    ? `dia chuvoso (previsão de ${consensusDayMm.toFixed(1)} mm) — leve capa/guarda-chuva`
                    : consensusDayMm >= 3
                      ? `possibilidade de chuva fraca a isolada (${consensusDayMm.toFixed(1)} mm ao longo do dia)`
                      : `tempo firme ou chuvisco passageiro (${consensusDayMm.toFixed(1)} mm previstos)`;
                const seaPart = marHojeOrla?.ondas
                  ? `mar em ${marHojeOrla.ondas} nas praias abertas (mais calmo nas enseadas como Joana e Areia Negra)`
                  : 'mar em monitoramento costeiro';
                const riverPart = rj
                  ? `Rio Jundiá está estável/seguro em ${rj.nivel_rio} (${jundiaPct.toFixed(0)}% da calha)`
                  : 'Rio Jundiá monitorado pelo INEA';
                return `${rainPart}; ${seaPart}; ${riverPart}.`;
              })();

              return (
                <section className="space-y-4 min-w-0 w-full">
                  {/* Barra de Resumo em Linguagem Simples + Relógio Único de Frescor */}
                  <div className="rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs shadow-2xs">
                    <p className="text-slate-700 dark:text-[#E5E5E5]/90 leading-relaxed">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      {plainOverviewMsg}
                    </p>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 shrink-0">
                      {loading ? 'Atualizando dados...' : pageFreshness.text}
                    </span>
                  </div>

                  {/* 1. HERO ATMOSFÉRICO PRINCIPAL + TIMELINE HORÁRIA INTEGRADA */}
                  <div className="rounded-2xl bg-gradient-to-br from-[#14213D] via-[#192B50] to-[#0F1B35] dark:from-[#162749] dark:via-[#12203E] dark:to-[#0A1326] border border-[#1E335E] dark:border-[#2A3E68] text-white p-5 sm:p-7 space-y-5 shadow-sm min-w-0 overflow-hidden">
                    {/* Topo limpo sem repetições */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <h1 className="font-display text-xl sm:text-2xl lg:text-[26px] font-bold tracking-tight text-white">
                          Rio das Ostras, RJ
                        </h1>
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/10 text-white/85 border border-white/15">
                          Tempo Agora
                        </span>
                        {boletimMeta?.astronomia?.estacao_ano && (
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-white/5 text-white/70 border border-white/10">
                            {boletimMeta.astronomia.estacao_ano}
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => setActiveTab('alertas')}
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer max-w-full sm:whitespace-nowrap ${
                          hasAlertaVigenteHoje
                            ? 'bg-[#FF8244]/20 text-[#FFBE99] border-[#FF8244]/50 hover:bg-[#FF8244]/30'
                            : 'bg-emerald-500/15 text-emerald-300 border-emerald-400/35 hover:bg-emerald-500/25'
                        }`}
                        title="Abrir painel completo de Alertas Oficiais (INMET e Marinha)"
                      >
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            hasAlertaVigenteHoje ? 'bg-[#FF8244] animate-pulse' : 'bg-emerald-400 animate-pulse'
                          }`}
                        />
                        <span className="truncate">{heroAlertStatus}</span>
                      </button>
                    </div>

                    {/* Núcleo do Hero: Temperatura + Condição | Pílulas de Saúde & Janelas */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
                      <div className="lg:col-span-6 flex items-center gap-4 sm:gap-5 min-w-0">
                        <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl bg-white/10 border border-white/15 flex items-center justify-center shrink-0 backdrop-blur-xs">
                          <ForecastWeatherIcon kind={todayHeroIconKind} className="w-10 h-10 sm:w-11 sm:h-11" />
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex items-baseline gap-1.5 leading-none">
                            <span className="font-display text-5xl sm:text-7xl font-bold tracking-tight text-white tabular-nums">
                              {currentTempVal !== undefined && currentTempVal !== null
                                ? `${Math.round(currentTempVal)}°`
                                : loading
                                  ? '...'
                                  : '—'}
                            </span>
                            <span className="font-display text-xl sm:text-2xl font-semibold text-[#FF8244]">C</span>
                          </div>
                          <h2 className="font-display text-base sm:text-lg font-semibold text-white leading-snug">
                            {mainCond}
                          </h2>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-white/75">
                            <span className="inline-flex items-center gap-1 whitespace-nowrap">
                              <Flame className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                              Sensação{' '}
                              <strong className="text-white tabular-nums">
                                {currentSensacaoVal !== undefined && currentSensacaoVal !== null
                                  ? `${Math.round(currentSensacaoVal)}°C`
                                  : loading
                                    ? 'Atualizando...'
                                    : '—'}
                              </strong>
                            </span>
                            {todayModel?.tempMin != null && todayModel?.tempMax != null && (
                              <span className="tabular-nums whitespace-nowrap">
                                <span className="text-white/40 mr-2">·</span>
                                Mín <strong className="text-white">{todayModel.tempMin}°</strong> / Máx{' '}
                                <strong className="text-white">{todayModel.tempMax}°</strong>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="lg:col-span-6 lg:border-l lg:border-white/12 lg:pl-6 space-y-2.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 text-white/90">
                            <Eye className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>
                              Céu:{' '}
                              <strong className="text-white">
                                {hojeDiaResumo?.pilares?.ceu?.val ||
                                  (openMeteo?.current ? wmoToPtBr(openMeteo.current.weather_code) : 'Ativo')}
                              </strong>
                            </span>
                          </span>
                          {alertNote && (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FF8244]/20 border border-[#FF8244]/40 text-[#FFBE99] font-semibold">
                              <AlertTriangle className="w-3 h-3 text-[#FF8244] shrink-0" />
                              {alertNote}
                            </span>
                          )}
                          {liveHeat?.agora && (
                            <button
                              type="button"
                              onClick={() => setActiveTab('calor')}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 hover:border-[#FF8244] text-white/90 transition cursor-pointer"
                              title="Abrir Índice de Calor e Níveis COR-Rio (Rothfusz/NOAA + EHF)"
                            >
                              <span>IC agora:</span>
                              <strong className="text-white tabular-nums">
                                {liveHeat.agora.ic_rede_c != null ? `${liveHeat.agora.ic_rede_c.toFixed(1)}°C` : '—'}
                              </strong>
                              <span style={{ color: liveHeat.agora.faixa_instantanea.cor }} className="font-bold">
                                · {liveHeat.agora.faixa_instantanea.faixa}
                              </span>
                              {(liveHeat.agora.cor_nivel_num || 1) >= 2 && (
                                <span style={{ color: liveHeat.agora.cor_hex }} className="font-semibold opacity-95">
                                  (COR Dia: {liveHeat.agora.cor_nivel})
                                </span>
                              )}
                            </button>
                          )}
                          <a
                            href={rjUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white/10 border border-white/15 hover:border-[#FF8244] text-white/90 transition"
                            title="Monitoramento Oficial Clima e Saúde MS (RJ — EHF)"
                          >
                            <span>Clima Saúde RJ:</span>
                            <strong className="text-white tabular-nums">
                              EHF {ehfVal !== undefined ? `${Number(ehfVal).toFixed(1)} (${ehfCls})` : ehfCls}
                            </strong>
                            <ExternalLink className="w-3 h-3 text-[#FF8244] shrink-0" />
                          </a>
                        </div>

                        {(hojeInspecao?.chuva?.janela_critica_horaria || hojeInspecao?.vento?.horario_pico || temRaiosAgora) && (
                          <div className="flex flex-col gap-1 text-xs text-white/75 pt-0.5">
                            {hojeInspecao?.chuva?.janela_critica_horaria && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                                <span>Janela crítica:</span>
                                <strong className="text-white font-medium">{hojeInspecao.chuva.janela_critica_horaria}</strong>
                              </div>
                            )}
                            {hojeInspecao?.vento?.horario_pico && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Wind className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                                <span>Pico de rajadas:</span>
                                <strong className="text-white font-medium">{hojeInspecao.vento.horario_pico}</strong>
                              </div>
                            )}
                            {temRaiosAgora && (
                              <div className="flex flex-wrap items-center gap-1.5 text-amber-200 font-medium">
                                <Zap className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                                <span>Raios:</span>
                                <span>{raiosTexto}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Faixa Horizontal Integrada: Próximas 12 Horas */}
                    {nextHoursStrip.length > 0 && (
                      <div className="pt-4 border-t border-white/12 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-white/65">
                            Próximas Horas · Evolução Prevista
                          </span>
                          <button
                            type="button"
                            onClick={() => setSubForTab('previsao', 'graficos')}
                            className="text-[11px] font-medium text-[#FF9D6E] hover:text-[#FF8244] transition cursor-pointer whitespace-nowrap"
                          >
                            Ver gráficos completos →
                          </button>
                        </div>

                        <div className="flex items-stretch gap-2 overflow-x-auto pb-1 scrollbar-thin">
                          {nextHoursStrip.map((pt, idx) => {
                            const hrNum = parseInt(String(pt.hour).slice(0, 2) || '12', 10);
                            const isDayHour = hrNum >= 6 && hrNum < 18;
                            const isNightClear = !isDayHour && pt.rainMm < 0.2 && pt.rainProb < 30;
                            const hrKind = (() => {
                              if (pt.rainMm >= 5 || (pt.rainMm >= 2 && pt.rainProb >= 80)) {
                                return isDayHour && pt.rainProb < 75 ? ('sun-rain' as const) : ('rain' as const);
                              }
                              if (pt.rainMm >= 0.2 || pt.rainProb >= 55) {
                                return isDayHour && pt.rainProb < 75 ? ('sun-drizzle' as const) : ('drizzle' as const);
                              }
                              if (pt.rainProb >= 30) {
                                return isDayHour ? ('partly-cloudy' as const) : ('cloudy' as const);
                              }
                              return isDayHour ? ('clear' as const) : ('cloudy' as const);
                            })();
                            return (
                              <div
                                key={`${pt.dayLabel}-${pt.hour}-${idx}`}
                                className={`min-w-[66px] flex-1 px-2.5 py-2 rounded-xl border text-center flex flex-col items-center justify-between gap-1 ${
                                  idx === 0
                                    ? 'bg-white/15 border-[#FF8244]/55'
                                    : 'bg-white/5 border-white/10'
                                }`}
                              >
                                <span className="text-[10.5px] font-mono text-white/75 tabular-nums">
                                  {idx === 0 ? 'Agora' : `${String(pt.hour).slice(0, 2)}h`}
                                </span>
                                {isNightClear ? (
                                  <Moon className="w-4 h-4 text-sky-200 my-0.5" />
                                ) : (
                                  <ForecastWeatherIcon kind={hrKind} className="w-4 h-4 my-0.5" />
                                )}
                                <span className="font-display text-sm font-bold text-white tabular-nums leading-none">
                                  {Math.round(pt.temp)}°
                                </span>
                                <span
                                  className={`text-[10px] font-mono tabular-nums leading-none ${
                                    pt.rainMm >= 0.2
                                      ? 'text-sky-300 font-semibold'
                                      : pt.rainProb >= 40
                                        ? 'text-sky-200/80'
                                        : 'text-white/40'
                                  }`}
                                >
                                  {pt.rainMm >= 0.2 ? `${pt.rainMm.toFixed(1)}mm` : `${Math.round(pt.rainProb)}%`}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. DOIS BLOCOS PRINCIPAIS 50/50 COM INDICADORES VISUAIS */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {/* Bloco Esquerdo: Chuva Prevista + Já Choveu/Restante + Rio Jundiá + Prev. 4d */}
                    <div className="min-w-0 overflow-hidden p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between gap-4 shadow-2xs">
                      <div className="space-y-3.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70">
                            <CloudRain className="w-4 h-4 text-[#FF8244] shrink-0" />
                            <span>Chuva &amp; Hidrologia Hoje</span>
                          </div>
                          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/25 tabular-nums whitespace-nowrap">
                            {probHoje
                              ? `${probHoje.probabilidade_pct ?? prevHoje?.chuva_prob_pct ?? '--'}% de probabilidade`
                              : `Rede 24h: ${acumulados?.resumo?.media_chuva_24h != null ? acumulados.resumo.media_chuva_24h.toFixed(1) : '--'} mm`}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-display text-3xl sm:text-[34px] font-bold tracking-tight text-[#14213D] dark:text-white tabular-nums leading-none">
                            {prevHoje
                              ? `${Number(prevHoje.chuva_media_modelos_mm ?? 0).toFixed(1)} mm`
                              : hojeDiaResumo?.pilares?.chuva?.val
                                ? hojeDiaResumo.pilares.chuva.val.split(' (')[0]
                                : '--'}
                          </span>
                          {(prevHoje?.intensidade_chuva || (hojeDiaResumo as any)?.intensidade_chuva) && (
                            <span
                              className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#FF8244]/12 text-[#C2410C] dark:text-[#FFAD85] border border-[#FF8244]/30"
                              title="Intensidade por volume 24h | Nível PLANCON"
                            >
                              {prevHoje?.intensidade_chuva || (hojeDiaResumo as any)?.intensidade_chuva}
                            </span>
                          )}
                        </div>

                        {/* Barra proporcional: Já choveu vs Restante */}
                        {obsMediaMm > 0 && (
                          <div className="space-y-1.5">
                            <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#0B1324] overflow-hidden flex border border-[#E5E5E5]/60 dark:border-[#233354]">
                              <div
                                className="h-full bg-sky-500 transition-all duration-300"
                                style={{ width: `${obsSharePct}%` }}
                                title={`Já choveu na rede: ${obsMediaMm.toFixed(1)} mm`}
                              />
                              {restSharePct > 0 && (
                                <div
                                  className="h-full bg-[#FF8244]/65 transition-all duration-300"
                                  style={{ width: `${restSharePct}%` }}
                                  title={restPrevMm !== null ? `Restante previsto: +${restPrevMm.toFixed(1)} mm` : ''}
                                />
                              )}
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <span className="text-sky-700 dark:text-sky-300 font-medium tabular-nums">
                                <span className="inline-block w-2 h-2 rounded-full bg-sky-500 mr-1.5 align-middle" />
                                Já choveu <strong>{obsMediaMm.toFixed(1)} mm</strong>{' '}
                                <span className="text-slate-500 dark:text-[#E5E5E5]/65">(máx {obsMaxMm.toFixed(1)} mm)</span>
                              </span>
                              {restPrevMm !== null && (
                                <span className="text-[#C2410C] dark:text-[#FFAD85] font-medium tabular-nums">
                                  <span className="inline-block w-2 h-2 rounded-full bg-[#FF8244] mr-1.5 align-middle" />
                                  Restante <strong>+{restPrevMm.toFixed(1)} mm</strong>
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {hasModelRainSpread && (
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75 bg-[#F7F8FA] dark:bg-[#0B1324] px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354]">
                            ECMWF/GFS/ICON estimam +{Number(remGlobalModelsMm).toFixed(1)} mm; fontes brasileiras (INMET/CPTEC/INEA) elevam o consenso para +{restPrevMm?.toFixed(1)} mm restantes hoje.
                          </div>
                        )}

                        {(hojeInspecao?.alerta_ativo || prevHoje?.tem_alerta_inmet || inmetOstrasVigentesHoje.length > 0) && (
                          <div className="text-xs font-medium text-[#C2410C] dark:text-[#FFAD85] flex flex-wrap items-center gap-1.5">
                            <AlertTriangle className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>
                              {consensusDayMm < 15
                                ? `Aviso preventivo (${inmetOstrasVigentesHoje[0]?.descricao || prevHoje?.fontes?.inmet_aviso_desc || 'INMET'}): pico isolado possível de ${hojeInspecao?.chuva?.taxa_horaria_pico || prevHoje?.taxa_horaria_pico || '< 5 mm/h'} · Teto P90 ${Number(prevHoje?.chuva_pico_convectivo_mm ?? hojeInspecao?.chuva?.teto_tempestade_alerta_mm ?? 10).toFixed(0)} mm (média geral prevista: ${consensusDayMm.toFixed(1)} mm).`
                                : `${inmetOstrasVigentesHoje[0]?.descricao || prevHoje?.fontes?.inmet_aviso_desc || 'Alerta INMET'}: ${hojeInspecao?.chuva?.taxa_horaria_pico || prevHoje?.taxa_horaria_pico || '20 a 30 mm/h'} · Teto ${Number(prevHoje?.chuva_pico_convectivo_mm ?? hojeInspecao?.chuva?.teto_tempestade_alerta_mm ?? 50).toFixed(0)} mm`}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Sub-faixa Hidrológica: Medidor Rio Jundiá + 4 dias */}
                      <div className="pt-3.5 border-t border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                        <button
                          type="button"
                          onClick={() => setActiveTab('rio')}
                          className="w-full text-left group cursor-pointer space-y-1.5"
                          title="Abrir monitoramento completo e gráfico do Rio Jundiá"
                        >
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-[#E5E5E5]/80 group-hover:text-[#FF8244] transition-colors">
                              <Waves className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                              <span>Rio Jundiá (INEA)</span>
                            </span>
                            <span className="inline-flex items-center gap-2 tabular-nums">
                              <strong className="font-display text-sm font-bold text-[#14213D] dark:text-white">
                                {rj ? rj.nivel_rio : boletimMeta?.kpis?.jundia_nivel || '--'}
                              </strong>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#FF8244]">
                                {rj ? `${rj.status_rio} · ${jundiaPct.toFixed(0)}%` : '--'}
                              </span>
                            </span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-slate-100 dark:bg-[#0B1324] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${jundiaBarColor}`}
                              style={{ width: `${Math.min(100, Math.max(4, jundiaPct))}%` }}
                            />
                          </div>
                        </button>

                        <div className="flex flex-col gap-1 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
                            <span>
                              {ineaHojeValido ? `INEA: ${ineaHoje.faixa_municipio_mm || ineaHoje.faixa_chuva_mm} · ` : ''}
                              {qtdFontes} fontes integradas (BR + ECMWF/GFS/ICON)
                            </span>
                            {boletimMeta?.kpis?.chuva_4d && (
                              <button
                                type="button"
                                onClick={() => setSubForTab('previsao', 'proximos-dias')}
                                className="font-semibold text-[#FF8244] hover:underline cursor-pointer whitespace-nowrap tabular-nums"
                              >
                                Prev. 4 dias: {boletimMeta.kpis.chuva_4d} →
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                            {rioFreshness.isStaleOver24h ? (
                              <span className="text-amber-700 dark:text-amber-300 font-semibold">{rioFreshness.text}</span>
                            ) : (
                              rioFreshness.text
                            )}
                          </div>
                          {inmetAvisosFuturosOstras.length > 0 && (
                            <div className="text-[#C2410C] dark:text-[#FFAD85] font-medium">
                              Aviso preventivo do INMET para os próx. {inmetAvisosFuturosOstras.length} dia(s): possibilidade isolada de {String(inmetAvisosFuturosOstras[0]?.descricao || 'chuva mais forte').toLowerCase()}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Bloco Direito: Vento / Rajadas + Mar na Orla + Protocolo */}
                    <div className="min-w-0 overflow-hidden p-5 sm:p-6 rounded-2xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between gap-4 shadow-2xs">
                      <div className="space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70">
                            <Wind className="w-4 h-4 text-[#FF8244] shrink-0" />
                            <span>Vento, Mar &amp; Orla</span>
                          </div>
                          {currentWindVal !== undefined && currentWindVal !== null && (
                            <span
                              className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/85 whitespace-nowrap"
                              title="Escala PLANCON / Beaufort (Tabela 7): Baixo ≤40 · Moderado 41–55 · Alto 56–75 · Muito Alto >75 km/h"
                            >
                              {liveWindPlancon.riscoLabel}
                            </span>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                          {/* Coluna Vento + Seta de Direção */}
                          <div className="space-y-1.5">
                            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/55">
                              Vento na Rede
                            </div>
                            <div className="flex items-center gap-2.5">
                              {currentWindDeg !== null && (
                                <span
                                  className="w-8 h-8 rounded-full bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-center justify-center shrink-0"
                                  title={`Direção predominante: ${currentWindDirLabel || '--'} (${Math.round(currentWindDeg)}°)`}
                                >
                                  <ArrowDown
                                    className="w-4 h-4 text-[#FF8244] transition-transform"
                                    style={{ transform: `rotate(${Math.round(currentWindDeg)}deg)` }}
                                  />
                                </span>
                              )}
                              <div className="font-display text-2xl sm:text-[28px] font-bold tracking-tight text-[#14213D] dark:text-white tabular-nums leading-none">
                                {currentWindVal !== undefined && currentWindVal !== null
                                  ? `${Math.round(currentWindVal)} km/h`
                                  : '--'}
                                {currentWindDirLabel && (
                                  <span className="text-sm font-semibold text-slate-500 dark:text-[#E5E5E5]/70 ml-1.5">
                                    {currentWindDirLabel}
                                  </span>
                                )}
                              </div>
                            </div>
                            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 tabular-nums">
                              Rajadas:{' '}
                              <strong className="text-[#FF8244]">
                                {currentGustVal !== undefined && currentGustVal !== null
                                  ? `${Math.round(Math.max(currentGustVal, currentWindVal ?? 0))} km/h`
                                  : hojeDiaResumo?.pilares?.vento?.val || '--'}
                              </strong>{' '}
                              <span className="text-slate-400 dark:text-[#E5E5E5]/55">
                                ({liveWindPlancon.gustTitulo})
                              </span>
                            </div>
                          </div>

                          {/* Coluna Mar na Orla */}
                          <button
                            type="button"
                            onClick={() => setActiveTab('orla')}
                            className="text-left sm:border-l sm:border-[#E5E5E5] dark:sm:border-[#233354] sm:pl-4 space-y-1 group cursor-pointer"
                            title="Abrir condições completas da Orla, Tábua de Marés e Balneabilidade"
                          >
                            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/55 group-hover:text-[#FF8244] transition-colors">
                              Mar na Orla →
                            </div>
                            <div className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#14213D] dark:text-white tabular-nums leading-tight">
                              {marHojeOrla?.ondas || hojeDiaResumo?.pilares?.mar?.val || orla?.mar_ondas || '--'}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                              {marHojeOrla?.estado || orla?.status_geral || 'Moderado'}
                            </div>
                          </button>
                        </div>

                        {/* Barra proporcional de Rajada na escala PLANCON */}
                        {(() => {
                          const gustNowNum = Number(effGustNow ?? 0);
                          const peakNum = gustPeakHoje != null ? Math.max(gustNowNum, Number(gustPeakHoje)) : gustNowNum;
                          const gustPct = Math.min(100, Math.max(4, Math.round((gustNowNum / 80) * 100)));
                          const peakPct = Math.min(100, Math.max(gustPct, Math.round((peakNum / 80) * 100)));
                          const gustBarTone = gustNowNum > 75 ? 'bg-rose-500' : gustNowNum > 55 ? 'bg-[#FF8244]' : gustNowNum > 40 ? 'bg-amber-500' : 'bg-emerald-500';
                          return (
                            <div className="space-y-1.5">
                              <div className="w-full h-2 rounded-full bg-slate-100 dark:bg-[#0B1324] overflow-hidden relative border border-[#E5E5E5]/60 dark:border-[#233354]">
                                {peakPct > gustPct && (
                                  <div
                                    className="h-full bg-slate-300 dark:bg-white/20 absolute left-0 top-0 transition-all duration-300"
                                    style={{ width: `${peakPct}%` }}
                                    title={`Rajada máxima hoje: ${Math.round(peakNum)} km/h`}
                                  />
                                )}
                                <div
                                  className={`h-full relative z-10 rounded-full transition-all duration-300 ${gustBarTone}`}
                                  style={{ width: `${gustPct}%` }}
                                  title={`Rajada atual: ${Math.round(gustNowNum)} km/h`}
                                />
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-[#E5E5E5]/70 tabular-nums">
                                <span>
                                  <span className={`inline-block w-2 h-2 rounded-full mr-1.5 align-middle ${gustBarTone}`} />
                                  Rajada atual <strong className="text-[#14213D] dark:text-white">{Math.round(gustNowNum)} km/h</strong>
                                </span>
                                <span>Escala PLANCON · Baixo ≤40 / Alto &gt;55 km/h</span>
                              </div>
                            </div>
                          );
                        })()}
                      </div>

                      {/* Sub-faixa Vento Ao Vivo & Protocolo PLANCON / Marinha */}
                      <div className="pt-3.5 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-col gap-1.5 text-[11px]">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-slate-500 dark:text-[#E5E5E5]/70">
                          <span className="font-mono">
                            {liveWindStation
                              ? `Ao vivo: ${liveWindStation.codigo}${windClock ? ` (${windClock})` : ''}${
                                  gustPeakHoje !== null ? ` · Máx hoje ${Number(gustPeakHoje).toFixed(0)} km/h` : ''
                                }`
                              : 'Ref. Open-Meteo (15 min)'}
                          </span>
                          {hojeInspecao?.alerta_ativo && hojeInspecao.vento?.rajada_faixa && (
                            <span className="font-semibold text-[#14213D] dark:text-white tabular-nums">
                              Pico prev.: {hojeInspecao.vento.rajada_faixa}
                            </span>
                          )}
                        </div>
                        {boletimMeta?.kpis && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('alertas')}
                            className="text-left inline-flex items-center justify-between gap-2 text-slate-500 dark:text-[#E5E5E5]/70 hover:text-[#FF8244] transition cursor-pointer"
                          >
                            <span>PLANCON / Marinha (Área Delta):</span>
                            <strong className="text-[#14213D] dark:text-white font-semibold">
                              {boletimMeta.kpis.plancon_status} · {boletimMeta.kpis.aviso_marinha} →
                            </strong>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* 3. PAINEL ENXUTO: ATMOSFERA & ASTRONOMIA SEM CAIXAS + MAPA COMPACTO */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
                    {/* Atmosfera, Sol & Rede */}
                    <div className="lg:col-span-8 min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-5 sm:p-6 flex flex-col justify-between gap-4 shadow-2xs">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70">
                          Condições Atmosféricas, Sol &amp; Rede
                        </h3>
                        <span className="text-xs font-medium text-[#14213D] dark:text-white">{todayDateFull}</span>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-5">
                        {/* Umidade */}
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60">
                            <Droplets className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Umidade do Ar</span>
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                            {currentHumVal !== undefined && currentHumVal !== null
                              ? `${Math.round(currentHumVal)}%`
                              : hojeDiaResumo?.pilares?.umid?.val || '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            <div>{humStatusLabel}</div>
                            {hojeDiaResumo?.pilares?.umid?.val && (
                              <div className="text-[10.5px] opacity-85">Prev. diária: {hojeDiaResumo.pilares.umid.val}</div>
                            )}
                          </div>
                        </div>

                        {/* Pressão */}
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60">
                            <Gauge className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Pressão Atm.</span>
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                            {currentPressVal != null ? `${Math.round(currentPressVal)} hPa` : '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            {pressStatusLabel}
                          </div>
                        </div>

                        {/* UV */}
                        <a
                          href={acumulados?.uv_tempo_real?.url_estacao || 'https://www.wunderground.com/dashboard/pws/IRIODA17'}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="space-y-1 min-w-0 group block"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60 group-hover:text-[#FF8244] transition-colors">
                            <Sun className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Índice UV</span>
                            <ExternalLink className="w-3 h-3 opacity-60 shrink-0" />
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#FF8244] tabular-nums">
                            {acumulados?.uv_tempo_real?.uv != null ? `${acumulados.uv_tempo_real.uv.toFixed(0)} - ${uvLabel}` : '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            {acumulados?.uv_tempo_real?.radiacao_solar != null
                              ? `${acumulados.uv_tempo_real.estacao_referencia} (${acumulados.uv_tempo_real.radiacao_solar.toFixed(0)} W/m²)`
                              : 'Tempo real • IRIODA17'}
                          </div>
                        </a>

                        {/* Nascer & Pôr */}
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60">
                            <Sunrise className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Nascer &amp; Pôr</span>
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                            {boletimMeta?.astronomia
                              ? `${boletimMeta.astronomia.nascer_sol} · ${boletimMeta.astronomia.por_sol}`
                              : '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            {boletimMeta?.astronomia ? `${boletimMeta.astronomia.duracao_dia} de Sol` : '--'}
                          </div>
                        </div>

                        {/* Fase da Lua */}
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60">
                            <Moon className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Fase da Lua</span>
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white leading-tight">
                            {boletimMeta?.astronomia?.fase_lua || '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            {boletimMeta?.astronomia?.visibilidade_lua ||
                              (boletimMeta?.astronomia?.iluminacao_lua ? `Ilum. ${boletimMeta.astronomia.iluminacao_lua}` : '--')}
                          </div>
                        </div>

                        {/* Média Rede 24h (Acesso rápido aos Acumulados) */}
                        <button
                          type="button"
                          onClick={() => setActiveTab('chuva')}
                          className="text-left space-y-1 min-w-0 group cursor-pointer"
                        >
                          <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-slate-400 dark:text-[#E5E5E5]/60 group-hover:text-[#FF8244] transition-colors">
                            <Activity className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                            <span>Média Rede 24h →</span>
                          </div>
                          <div className="font-display text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white tabular-nums">
                            {acumulados?.resumo?.media_chuva_24h != null ? `${acumulados.resumo.media_chuva_24h.toFixed(1)} mm` : '--'}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                            {acumulados?.resumo?.maior_acumulado_24h != null
                              ? `Pico: ${acumulados.resumo.maior_acumulado_24h.toFixed(1)} mm (8 pontos)`
                              : 'Rede telemétrica ativa'}
                          </div>
                        </button>
                      </div>
                    </div>

                    {/* Localização & Mapa Compacto */}
                    <div className="lg:col-span-4 min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-2xl p-4 sm:p-5 flex flex-col justify-between gap-3 shadow-2xs">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <div className="inline-flex items-center gap-1.5 font-semibold text-[#14213D] dark:text-white">
                          <MapPin className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                          <span>Rio das Ostras, RJ</span>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">22.52°S · 41.94°W</span>
                      </div>

                      <div className="flex-1 min-h-[128px] w-full rounded-xl overflow-hidden bg-[#F7F8FA] dark:bg-[#0B1324] flex items-center justify-center p-2">
                        <img
                          src={`${SITE_BASE}/${isDark ? 'img/mapa_rj_marcado_hd_dark.png' : 'img/mapa_rj_marcado_hd.png'}`}
                          alt="Mapa do Estado do Rio de Janeiro com marcação de Rio das Ostras"
                          referrerPolicy="no-referrer"
                          className="w-full h-auto max-h-36 object-contain rounded transition-all"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                        <span>Região dos Lagos · Costa do Sol</span>
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-semibold">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                          Ao vivo
                        </span>
                      </div>
                    </div>
                  </div>
                </section>
              );
            })()}

            {showSub('graficos') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-7 space-y-5">
                {/* Cabeçalho do Card */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E5E5] dark:border-[#233354] pb-4">
                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-bold text-[#14213D] dark:text-white">
                      Gráficos de Tendência Horária
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                      Evolução contínua projetada pelos modelos numéricos de alta resolução
                    </p>
                  </div>
                </div>

                {/* Barra Compacta de Menus Clicáveis (Variável | Horários | Valores | Salvar Instagram) */}
                {(() => {
                  const metricOptions: {
                    id: ChartMetric;
                    label: string;
                    desc: string;
                    Icon: React.ComponentType<{ className?: string }>;
                  }[] = [
                    { id: 'temp', label: 'Temperatura', desc: 'Mínima, Máxima e Sensação Térmica', Icon: Thermometer },
                    { id: 'rain', label: 'Chuva', desc: 'Volume mm/h e Probabilidade (%)', Icon: CloudRain },
                    { id: 'wind', label: 'Vento e Rajadas', desc: 'Vento médio, Rajadas e Direção', Icon: Wind },
                    { id: 'pressure', label: 'Pressão', desc: 'Pressão atmosférica (hPa)', Icon: Gauge },
                    { id: 'humidity', label: 'Umidade', desc: 'Umidade relativa do ar (%)', Icon: Droplets },
                  ];
                  const activeMetricOpt = metricOptions.find((m) => m.id === chartMetric) || metricOptions[0];
                  const ActiveMetricIcon = activeMetricOpt.Icon;

                  const horizonPresets = [
                    { label: '24h', count: 24 },
                    { label: '48h', count: 48 },
                    { label: '72h', count: 72 },
                    { label: '5 dias', count: 120 },
                    { label: '7 dias', count: 168 },
                    { label: '8 dias', count: 192 },
                  ];

                  const activeDayIdx = chartDayOptions.indexOf(chartDayFilter);
                  const activePeriodText =
                    chartDayFilter === 'all'
                      ? `Próximas ${horizonCount}h`
                      : activeDayIdx === 0
                        ? `Hoje (${chartDayFilter}) · 00:00–23:59`
                        : activeDayIdx === 1
                          ? `Amanhã (${chartDayFilter}) · 00:00–23:59`
                          : `${chartDayFilter} · 00:00–23:59`;

                  const handleExportChart = async (fmt: InstagramFormat) => {
                    const pts = displayedChartPoints.slice(
                      0,
                      chartDayFilter === 'all' ? horizonCount : displayedChartPoints.length
                    );
                    if (!pts.length) return;
                    setChartExportingFmt(fmt);
                    setChartExportDone(null);
                    try {
                      const useDark =
                        chartExportTheme === 'auto' ? isDark : chartExportTheme === 'dark';
                      await exportChartToInstagramPng({
                        points: pts,
                        metric: chartMetric,
                        periodLabel: activePeriodText,
                        format: fmt,
                        darkTheme: useDark,
                        showValues: showChartValues,
                        siteBase: SITE_BASE,
                      });
                      setChartExportDone(fmt === 'story' ? 'Stories 9:16 salvo em Ultra HD!' : 'Post 4:5 salvo em 3240×4050!');
                      window.setTimeout(() => setChartExportDone(null), 3500);
                    } catch (err) {
                      console.error('Erro ao exportar gráfico para Instagram:', err);
                    } finally {
                      setChartExportingFmt(null);
                    }
                  };

                  return (
                    <div ref={chartToolbarRef} className="relative flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Aba Clicável 1: Escolher Variável Meteorológica */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenChartMenu((v) => (v === 'metric' ? null : 'metric'))}
                            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                              openChartMenu === 'metric'
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244]'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            <ActiveMetricIcon className={`w-3.5 h-3.5 ${openChartMenu === 'metric' ? 'text-[#FF8244] dark:text-[#000000]' : 'text-[#FF8244]'}`} />
                            <span className="text-[11px] font-mono opacity-70 hidden sm:inline">Gráfico:</span>
                            <span>{activeMetricOpt.label}</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openChartMenu === 'metric' ? 'rotate-180' : ''}`} />
                          </button>

                          {openChartMenu === 'metric' && (
                            <div className="absolute left-0 top-full mt-1.5 z-30 w-72 rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-1.5 space-y-1">
                              <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-[#E5E5E5]/55">
                                Variável do Gráfico
                              </div>
                              {metricOptions.map((m) => {
                                const MIcon = m.Icon;
                                const active = chartMetric === m.id;
                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => {
                                      setChartMetric(m.id);
                                      setOpenChartMenu(null);
                                    }}
                                    className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                                      active
                                        ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]'
                                        : 'text-[#14213D] dark:text-[#E5E5E5] hover:bg-[#F7F8FA] dark:hover:bg-[#14213D]'
                                    }`}
                                  >
                                    <div className="flex items-start gap-2.5 min-w-0">
                                      <MIcon className={`w-4 h-4 mt-0.5 shrink-0 ${active ? 'text-[#FF8244] dark:text-[#000000]' : 'text-[#FF8244]'}`} />
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold leading-tight">{m.label}</div>
                                        <div className={`text-[10px] leading-tight mt-0.5 ${active ? 'opacity-80' : 'text-slate-500 dark:text-[#E5E5E5]/65'}`}>
                                          {m.desc}
                                        </div>
                                      </div>
                                    </div>
                                    {active && <Check className="w-3.5 h-3.5 shrink-0" />}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Aba Clicável 2: Escolher Horários / Dia Completo */}
                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenChartMenu((v) => (v === 'period' ? null : 'period'))}
                            className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-mono font-semibold border transition-colors cursor-pointer ${
                              openChartMenu === 'period'
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244]'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            <Clock className={`w-3.5 h-3.5 ${openChartMenu === 'period' ? 'text-[#FF8244] dark:text-[#000000]' : 'text-[#FF8244]'}`} />
                            <span>{activePeriodText}</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openChartMenu === 'period' ? 'rotate-180' : ''}`} />
                          </button>

                          {openChartMenu === 'period' && (
                            <div className="absolute left-0 top-full mt-1.5 z-30 w-80 max-w-[90vw] rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-3 space-y-3">
                              {chartDayOptions.length > 0 && (
                                <div className="space-y-1.5">
                                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-[#E5E5E5]/55">
                                    Dia Completo (00:00 às 23:59)
                                  </div>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    {chartDayOptions.map((d, idx) => {
                                      const active = chartDayFilter === d;
                                      const label = idx === 0 ? `Hoje (${d})` : idx === 1 ? `Amanhã (${d})` : d;
                                      return (
                                        <button
                                          key={d}
                                          type="button"
                                          onClick={() => {
                                            setChartDayFilter(d);
                                            setOpenChartMenu(null);
                                          }}
                                          className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold text-left transition-colors cursor-pointer flex items-center justify-between border ${
                                            active
                                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244]'
                                              : 'bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                                          }`}
                                        >
                                          <span className="truncate">{label}</span>
                                          {active && <Check className="w-3 h-3 shrink-0" />}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}

                              <div className="space-y-1.5 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400 dark:text-[#E5E5E5]/55">
                                  Janelas Contínuas (a partir de agora)
                                </div>
                                <div className="grid grid-cols-3 gap-1.5">
                                  {horizonPresets.map((h) => {
                                    const active = chartDayFilter === 'all' && horizonCount === h.count;
                                    return (
                                      <button
                                        key={h.label}
                                        type="button"
                                        onClick={() => {
                                          setChartDayFilter('all');
                                          setHorizonCount(h.count);
                                          setOpenChartMenu(null);
                                        }}
                                        className={`px-2.5 py-1.5 rounded-lg text-xs font-mono font-semibold text-center transition-colors cursor-pointer border ${
                                          active
                                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244]'
                                            : 'bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                                        }`}
                                      >
                                        {h.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Ações à direita: Valores ON/OFF + Salvar Gráfico Instagram (Stories / Post) */}
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setShowChartValues((v) => !v)}
                          className={`px-3 py-2 text-xs font-mono font-bold rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                            showChartValues
                              ? 'bg-[#14213D] dark:bg-[#FF8244] border-[#14213D] dark:border-[#FF8244] text-white dark:text-[#000000]'
                              : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/75 hover:border-[#FF8244]'
                          }`}
                        >
                          Valores: {showChartValues ? 'ON' : 'OFF'}
                        </button>

                        <div className="relative">
                          <button
                            type="button"
                            onClick={() => setOpenChartMenu((v) => (v === 'instagram' ? null : 'instagram'))}
                            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                              openChartMenu === 'instagram'
                                ? 'bg-[#FF8244] text-[#000000] border-[#FF8244]'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            <Camera className={`w-3.5 h-3.5 ${openChartMenu === 'instagram' ? 'text-[#000000]' : 'text-[#FF8244]'}`} />
                            <span>Salvar Instagram</span>
                            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${openChartMenu === 'instagram' ? 'rotate-180' : ''}`} />
                          </button>

                          {openChartMenu === 'instagram' && (
                            <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-30 w-80 max-w-[90vw] rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-3 space-y-2.5">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                                <div>
                                  <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                    Exportar Gráfico em Ultra HD
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                    PNG sem perda · 2160px (@tempoemriodasostras)
                                  </div>
                                </div>
                              </div>

                              <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/70">Fundo da imagem:</span>
                                <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                  {(
                                    [
                                      { id: 'auto', label: 'Site' },
                                      { id: 'dark', label: 'Escuro' },
                                      { id: 'light', label: 'Claro' },
                                    ] as const
                                  ).map((t) => (
                                    <button
                                      key={t.id}
                                      type="button"
                                      onClick={() => setChartExportTheme(t.id)}
                                      className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                                        chartExportTheme === t.id
                                          ? 'bg-[#FF8244] text-[#000000]'
                                          : 'text-slate-600 dark:text-[#E5E5E5]/75'
                                      }`}
                                    >
                                      {t.label}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              <div className="space-y-1.5 pt-0.5">
                                <button
                                  type="button"
                                  disabled={chartExportingFmt !== null}
                                  onClick={() => handleExportChart('story')}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Smartphone className="w-4 h-4 text-[#FF8244] shrink-0" />
                                    <div>
                                      <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                        {chartExportingFmt === 'story' ? 'Gerando Stories...' : 'Stories Instagram (9:16)'}
                                      </div>
                                      <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                        Até 3240 × 5760 px · Ultra HD PNG
                                      </div>
                                    </div>
                                  </div>
                                  <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                </button>

                                <button
                                  type="button"
                                  disabled={chartExportingFmt !== null}
                                  onClick={() => handleExportChart('post')}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Square className="w-4 h-4 text-[#FF8244] shrink-0" />
                                    <div>
                                      <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                        {chartExportingFmt === 'post' ? 'Gerando Post...' : 'Post Feed Instagram (4:5)'}
                                      </div>
                                      <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                        3240 × 4050 px · Ultra HD PNG
                                      </div>
                                    </div>
                                  </div>
                                  <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                </button>
                              </div>

                              {chartExportDone && (
                                <div className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-1">
                                  <Check className="w-3.5 h-3.5 shrink-0" />
                                  <span>{chartExportDone}</span>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Gráfico SVG Taller & Proporcional */}
                <HourlyChart
                  data={displayedChartPoints}
                  metric={chartMetric}
                  horizonCount={chartDayFilter === 'all' ? horizonCount : Math.max(displayedChartPoints.length, 24)}
                  showValues={showChartValues}
                  dayFilter={chartDayFilter}
                />

                {/* Resumo Estatístico do Período (Sincronizado 100% com Previsão Oficial) */}
                {(() => {
                  const statsPts = displayedChartPoints.slice(0, chartDayFilter === 'all' ? horizonCount : displayedChartPoints.length);
                  const maxT = statsPts.length ? statsPts.reduce((prev, curr) => (curr.temp > prev.temp ? curr : prev), statsPts[0]) : null;
                  const minT = statsPts.length ? statsPts.reduce((prev, curr) => (curr.temp < prev.temp ? curr : prev), statsPts[0]) : null;
                  const totalRainStats = statsPts.reduce((acc, p) => acc + p.rainMm, 0);
                  const maxRainStats = statsPts.length ? statsPts.reduce((prev, curr) => (curr.rainMm > prev.rainMm ? curr : prev), statsPts[0]) : null;
                  const maxProbStats = statsPts.length ? Math.max(...statsPts.map((p) => p.rainProb || 0)) : 0;
                  const maxW = statsPts.length ? statsPts.reduce((prev, curr) => (curr.windKmh > prev.windKmh ? curr : prev), statsPts[0]) : null;
                  const maxG = statsPts.length
                    ? statsPts.reduce(
                        (prev, curr) => ((curr.windGustKmh ?? curr.windKmh) > (prev.windGustKmh ?? prev.windKmh) ? curr : prev),
                        statsPts[0]
                      )
                    : null;
                  const gustKmh = maxG ? (maxG.windGustKmh ?? maxG.windKmh) : 0;
                  return (
                <div className="pt-4 border-t border-[#E5E5E5] dark:border-[#233354] space-y-4">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60 font-bold">
                      Resumo Estatístico ({chartDayFilter === 'all' ? `${horizonCount}h Projetadas` : `${chartDayFilter} · 00:00–23:59`})
                    </h3>
                    <span className="text-[11px] font-mono text-[#FF8244]">
                      {statsPts.length} pontos horários
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    {/* KPI 1: Temperatura Máxima */}
                    <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 font-medium">Temp. Máxima</div>
                      <div className="text-xl sm:text-2xl font-bold font-mono text-[#FF8244]">
                        {maxT ? `${maxT.temp.toFixed(1)}°C` : '--'}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/50 truncate">
                        {maxT ? `às ${maxT.hour.slice(0, 5)} (${maxT.dayLabel})` : ''}
                      </div>
                    </div>

                    {/* KPI 2: Temperatura Mínima */}
                    <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 font-medium">Temp. Mínima</div>
                      <div className="text-xl sm:text-2xl font-bold font-mono text-blue-500 dark:text-blue-400">
                        {minT ? `${minT.temp.toFixed(1)}°C` : '--'}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/50 truncate">
                        {minT ? `às ${minT.hour.slice(0, 5)} (${minT.dayLabel})` : ''}
                      </div>
                    </div>

                    {/* KPI 3: Chuva Total Acumulada */}
                    <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 font-medium">Chuva Total</div>
                      <div className="text-xl sm:text-2xl font-bold font-mono text-[#14213D] dark:text-white">
                        {`${totalRainStats.toFixed(1)} mm`}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/50 truncate">
                        {maxRainStats && maxRainStats.rainMm > 0
                          ? `Pico: ${maxRainStats.rainMm.toFixed(1)}mm (${maxRainStats.hour.slice(0, 5)}) · ${maxProbStats}%`
                          : maxProbStats > 0
                            ? `Sem chuva prevista (${maxProbStats}%)`
                            : 'Sem chuva prevista'}
                      </div>
                    </div>

                    {/* KPI 4: Vento / Rajada Máxima */}
                    <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                      <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 font-medium">Vento / Rajada Máx</div>
                      <div className="text-xl sm:text-2xl font-bold font-mono text-emerald-600 dark:text-emerald-400">
                        {maxW ? `${maxW.windKmh.toFixed(0)} / ${gustKmh.toFixed(0)} km/h` : '--'}
                      </div>
                      <div className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/50 truncate">
                        {maxW && maxG ? `Dir: ${maxW.windDir} · Raj. ${gustKmh.toFixed(0)} km/h (${maxG.hour.slice(0, 5)})` : ''}
                      </div>
                    </div>
                  </div>

                  {/* Tabela / Detalhamento Horário Vertical (Rolagem móvel natural) */}
                  <div className="mt-4 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#14213D] dark:text-white">
                        Detalhamento Hora a Hora
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/60 font-mono">
                        Rolagem vertical
                      </span>
                    </div>

                    <div className="divide-y divide-[#E5E5E5] dark:divide-[#233354] rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] overflow-hidden max-h-72 overflow-y-auto scrollbar-thin">
                      {statsPts.map((pt, i) => (
                        <div key={i} className="px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#14213D] dark:text-white w-11">
                              {pt.hour.slice(0, 5)}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                              {pt.dayLabel}
                            </span>
                          </div>

                          <div className="flex items-center gap-3">
                            <span className="font-mono font-bold text-[#FF8244]">
                              {pt.temp.toFixed(0)}°C
                            </span>
                            <span className={`font-mono text-[11px] ${pt.rainMm > 0 ? 'text-blue-500 font-bold' : 'text-slate-400 dark:text-[#E5E5E5]/40'}`}>
                              {pt.rainMm > 0 ? `${pt.rainMm.toFixed(1)} mm` : '0 mm'}
                            </span>
                            <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                              {pt.windKmh.toFixed(0)} km/h {pt.windDir}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
                  );
                })()}
              </section>
            )}

            {showSub('proximos-dias') && (() => {
              const diasResumo = boletimMeta?.dias_resumo ?? [];
              const safeForecastIdx = diasResumo.length > 0 ? Math.max(0, Math.min(forecastDayIdx, diasResumo.length - 1)) : 0;
              const isCarousel = forecastViewMode === 'carousel';
              const totalPairs = Math.max(1, Math.ceil(diasResumo.length / 2));
              const activePairIdx = Math.floor(safeForecastIdx / 2);
              const pairStart = activePairIdx * 2;
              const pairDays = diasResumo.slice(pairStart, pairStart + 2);
              const hasPrevPair = activePairIdx > 0;
              const hasNextPair = activePairIdx < totalPairs - 1;
              const stepPair = (delta: number) => {
                setForecastDayIdx((cur) => {
                  const safeCur = diasResumo.length > 0 ? Math.max(0, Math.min(cur, diasResumo.length - 1)) : 0;
                  const nextPair = Math.max(0, Math.min(totalPairs - 1, Math.floor(safeCur / 2) + delta));
                  return nextPair * 2;
                });
              };
              const formatPairLabel = (startIdx: number) => {
                const first = diasResumo[startIdx];
                const second = diasResumo[startIdx + 1];
                if (!first) return '';
                const m1 = formatForecastDayChipMeta(first.dia);
                const m2 = second ? formatForecastDayChipMeta(second.dia) : null;
                const l1 = m1.shortDate || m1.shortWeek;
                return m2 ? `${l1} – ${m2.shortDate || m2.shortWeek}` : l1;
              };

              const renderDayCard = (d: (typeof diasResumo)[number], idx: number) => {
                const omMin = openMeteo?.daily?.temperature_2m_min?.[idx];
                const omMax = openMeteo?.daily?.temperature_2m_max?.[idx];
                const textoOficial =
                  Array.isArray(d.informe_populacao) && d.informe_populacao.length > 0
                    ? d.informe_populacao.join(' ')
                    : d.descricao;
                const chipMeta = formatForecastDayChipMeta(d.dia);
                const hasAlert =
                  d.badge?.toUpperCase().includes('AVISO') ||
                  d.badge?.toUpperCase().includes('ATENÇÃO') ||
                  d.badge?.toUpperCase().includes('ALERTA') ||
                  d.badge?.toUpperCase().includes('MÁXIMO') ||
                  d.badge_tipo === 'warning' ||
                  d.badge_tipo === 'danger';

                const windParts = splitPillarParenDetail(d.pilares?.vento?.val);
                const waveParts = splitPillarParenDetail(d.pilares?.mar?.val);

                return (
                  <div
                    key={d.dia}
                    className="px-3.5 py-3 sm:px-4 sm:py-3.5 rounded-xl transition-all space-y-2.5 border bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] flex flex-col h-full"
                  >
                    {/* Cabeçalho limpo e compacto do dia */}
                    <div className="pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <Calendar className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                          <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                            {d.dia}
                          </span>
                          {(chipMeta.isToday || chipMeta.isTomorrow) && (
                            <span className="px-1.5 py-0.5 rounded bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] text-[9.5px] font-mono font-bold uppercase leading-none">
                              {chipMeta.isToday ? 'Hoje' : 'Amanhã'}
                            </span>
                          )}
                        </div>
                        {d.badge && (
                          <span
                            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold tracking-tight border whitespace-nowrap shrink-0 ${
                              hasAlert
                                ? 'bg-[#FF8244]/15 text-[#9A3412] dark:text-[#FFAD85] border-[#FF8244]/40'
                                : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5]/90 border-[#E5E5E5] dark:border-[#233354]'
                            }`}
                          >
                            {hasAlert && <AlertTriangle className="w-2.5 h-2.5 text-[#FF8244] shrink-0" />}
                            {d.badge}
                          </span>
                        )}
                      </div>
                      {d.subtitulo && (
                        <h3 className="font-display text-[14.5px] sm:text-[15px] font-semibold text-[#14213D] dark:text-white leading-snug mt-1.5">
                          {d.subtitulo}
                        </h3>
                      )}
                    </div>

                    {/* Pilares Meteorológicos compactos em 2 níveis (sem perder nenhuma informação) */}
                    {d.pilares && (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
                          {d.pilares.temp?.val && (
                            <div className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] flex flex-col gap-0.5">
                              <span className="text-slate-500 dark:text-[#E5E5E5]/65 font-mono font-bold uppercase tracking-wide text-[9px] leading-none flex items-center gap-1">
                                <Thermometer className="w-2.5 h-2.5 text-[#FF8244] shrink-0" /> Temperatura
                              </span>
                              <div className="font-display text-[13px] font-bold text-[#14213D] dark:text-white leading-tight tabular-nums">
                                {d.pilares.temp.val}
                              </div>
                              {(d.sensacao_faixa || d.pilares?.umid?.val) && (
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-[1.25]">
                                  {d.sensacao_faixa ? `Sensação ${d.sensacao_faixa}` : ''}
                                  {d.sensacao_faixa && d.pilares?.umid?.val ? ' · ' : ''}
                                  {d.pilares?.umid?.val ? `UR ${d.pilares.umid.val}` : ''}
                                </div>
                              )}
                            </div>
                          )}

                          {d.pilares.vento?.val && (
                            <div className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] flex flex-col gap-0.5">
                              <span className="text-slate-500 dark:text-[#E5E5E5]/65 font-mono font-bold uppercase tracking-wide text-[9px] leading-none flex items-center gap-1">
                                <Wind className="w-2.5 h-2.5 text-[#FF8244] shrink-0" /> Vento &amp; Rajadas
                              </span>
                              <div className="font-display text-[13px] font-bold text-[#14213D] dark:text-white leading-tight">
                                {windParts.headline}
                              </div>
                              {windParts.detail && (
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-[1.25]">
                                  {windParts.detail}
                                </div>
                              )}
                            </div>
                          )}

                          {d.pilares.mar?.val && (
                            <div className="px-2.5 py-1.5 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] flex flex-col gap-0.5">
                              <span className="text-slate-500 dark:text-[#E5E5E5]/65 font-mono font-bold uppercase tracking-wide text-[9px] leading-none flex items-center gap-1">
                                <Waves className="w-2.5 h-2.5 text-[#FF8244] shrink-0" /> Mar na Orla
                              </span>
                              <div className="font-display text-[13px] font-bold text-[#14213D] dark:text-white leading-tight tabular-nums">
                                {waveParts.headline}
                              </div>
                              {waveParts.detail && (
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-[1.25]">
                                  {waveParts.detail}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {d.pilares.chuva?.val && (() => {
                          const prevDiaObj = (boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia?.[idx];
                          const fontesDia = prevDiaObj?.fontes;
                          const probObj = prevDiaObj?.probabilistico;
                          const modelChips: Array<{ name: string; val: string }> = [];
                          if (fontesDia?.inmet_cosmo_meteograma_mm !== undefined && fontesDia?.inmet_cosmo_meteograma_mm !== null) modelChips.push({ name: 'COSMO', val: `${Number(fontesDia.inmet_cosmo_meteograma_mm).toFixed(1)}` });
                          if (fontesDia?.inmet_vime_cosmo28_mm !== undefined && fontesDia?.inmet_vime_cosmo28_mm !== null) modelChips.push({ name: 'VIME 2.8', val: `${Number(fontesDia.inmet_vime_cosmo28_mm).toFixed(1)}` });
                          if (fontesDia?.inmet_vime_cosmo7_mm !== undefined && fontesDia?.inmet_vime_cosmo7_mm !== null) modelChips.push({ name: 'VIME 7', val: `${Number(fontesDia.inmet_vime_cosmo7_mm).toFixed(1)}` });
                          if (fontesDia?.cptec_wrf_mm !== undefined && fontesDia?.cptec_wrf_mm !== null) modelChips.push({ name: 'WRF', val: `${Number(fontesDia.cptec_wrf_mm).toFixed(1)}` });
                          if (fontesDia?.cptec_multimodel_mm !== undefined && fontesDia?.cptec_multimodel_mm !== null) modelChips.push({ name: 'Multi', val: `${Number(fontesDia.cptec_multimodel_mm).toFixed(1)}` });
                          if (fontesDia?.ecmwf_ifs_mm !== undefined && fontesDia?.ecmwf_ifs_mm !== null) modelChips.push({ name: 'ECMWF', val: `${Number(fontesDia.ecmwf_ifs_mm).toFixed(1)}` });
                          if (fontesDia?.gfs_mm !== undefined && fontesDia?.gfs_mm !== null) modelChips.push({ name: 'GFS', val: `${Number(fontesDia.gfs_mm).toFixed(1)}` });
                          if (fontesDia?.icon_mm !== undefined && fontesDia?.icon_mm !== null) modelChips.push({ name: 'ICON', val: `${Number(fontesDia.icon_mm).toFixed(1)}` });
                          if (fontesDia?.inea_faixa_municipio_mm) modelChips.push({ name: 'INEA', val: String(fontesDia.inea_faixa_municipio_mm) });
                          const intensLabel = prevDiaObj?.intensidade_chuva || (d as any)?.intensidade_chuva;
                          const probNum = probObj?.probabilidade_pct ?? prevDiaObj?.chuva_prob_pct;
                          return (
                            <div className="px-2.5 py-2 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="text-slate-500 dark:text-[#E5E5E5]/65 font-mono font-bold uppercase tracking-normal text-[9px] flex items-center gap-1">
                                    <CloudRain className="w-3 h-3 text-[#FF8244] shrink-0" /> Chuva Probabilística
                                  </span>
                                  <span className="font-display text-sm sm:text-[15px] font-bold text-[#14213D] dark:text-white tabular-nums leading-none">
                                    {prevDiaObj
                                      ? `${Number(prevDiaObj.chuva_media_modelos_mm ?? 0).toFixed(1)} mm`
                                      : d.pilares.chuva.val}
                                  </span>
                                  {probNum !== undefined && probNum !== null && (
                                    <span className="px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-semibold bg-sky-500/12 text-sky-700 dark:bg-sky-500/20 dark:text-sky-300 tabular-nums leading-none">
                                      {probNum}% prob.
                                    </span>
                                  )}
                                </div>

                                {intensLabel && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-semibold border whitespace-nowrap leading-none ${
                                      prevDiaObj?.tem_alerta_inmet
                                        ? 'bg-[#FF8244]/15 text-[#9A3412] dark:text-[#FFAD85] border-[#FF8244]/40'
                                        : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/85 border-[#E5E5E5] dark:border-[#233354]'
                                    }`}
                                  >
                                    {intensLabel}
                                  </span>
                                )}
                              </div>

                              {(prevDiaObj?.tem_alerta_inmet || probObj || (idx === 0 && (fontesDia?.observado_hoje_media_mm ?? 0) > 0)) && (
                                <div className="flex flex-wrap items-center gap-1">
                                  {(prevDiaObj?.tem_alerta_inmet || probObj) && (
                                    <div className="px-2 py-0.5 rounded text-[10px] font-mono leading-tight bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80 inline-block max-w-full">
                                      {prevDiaObj?.tem_alerta_inmet
                                        ? `Alerta ${prevDiaObj?.fontes?.inmet_aviso_desc || (d as any)?.alerta_inmet_desc || 'INMET'} nº ${prevDiaObj?.alerta_inmet_id || '--'} · Teto ${Number(prevDiaObj?.chuva_pico_convectivo_mm ?? 50).toFixed(0)} mm (${prevDiaObj?.taxa_horaria_pico || '20 a 30 mm/h'})`
                                        : `P25–P90: ${Number(probObj?.p25_mm ?? 0).toFixed(1)}–${Number(probObj?.p90_teto_mm ?? 0).toFixed(1)} mm`}
                                    </div>
                                  )}
                                  {idx === 0 && (fontesDia?.observado_hoje_media_mm ?? 0) > 0 && (
                                    <span className="px-2 py-0.5 rounded text-[10px] font-mono leading-tight bg-sky-500/10 dark:bg-sky-500/15 border border-sky-500/30 text-sky-800 dark:text-sky-200">
                                      {`Já choveu ${Number(fontesDia.observado_hoje_media_mm).toFixed(1)} mm (máx ${Number(fontesDia.observado_hoje_max_mm ?? fontesDia.observado_hoje_media_mm).toFixed(1)} mm)${fontesDia.restante_previsto_hoje_mm !== undefined && fontesDia.restante_previsto_hoje_mm !== null ? ` · Restante +${Number(fontesDia.restante_previsto_hoje_mm).toFixed(1)} mm` : ''}`}
                                    </span>
                                  )}
                                </div>
                              )}

                              {modelChips.length > 0 && (
                                <div className="pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center gap-1">
                                  <span className="text-[9.5px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/55 mr-0.5">
                                    Modelos (mm):
                                  </span>
                                  {modelChips.map((mc) => (
                                    <span
                                      key={mc.name}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[9.5px] font-mono leading-none"
                                    >
                                      <span className="text-slate-500 dark:text-[#E5E5E5]/60">{mc.name}</span>
                                      <span className="font-bold text-[#14213D] dark:text-white tabular-nums">{mc.val}</span>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}

                    {/* Informe detalhado com entrelinhamento moderno e 100% do conteúdo preservado */}
                    {Array.isArray(d.informe_populacao) && d.informe_populacao.length > 0 ? (
                      <div className="px-3.5 py-2.5 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] flex-1">
                        <div className="space-y-1.5 text-[11.5px] text-slate-700 dark:text-[#E5E5E5]/90 leading-[1.55] text-left">
                          {d.informe_populacao.map((paragrafo, pIdx) => (
                            <p key={pIdx}>{paragrafo}</p>
                          ))}
                        </div>
                      </div>
                    ) : textoOficial ? (
                      <div className="px-3.5 py-2.5 rounded-lg border bg-white dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] flex-1">
                        <p className="text-[11.5px] text-slate-700 dark:text-[#E5E5E5]/90 leading-[1.55] text-left">
                          {textoOficial}
                        </p>
                      </div>
                    ) : null}

                    {!d.pilares && omMin !== undefined && omMax !== undefined && (
                      <div className={`pt-1.5 border-t ${isDark ? 'border-[#233354] text-[#E5E5E5]/75' : 'border-[#E5E5E5] text-slate-500'} flex items-center gap-4 font-mono text-xs`}>
                        <span>Mín {Math.round(omMin)}°C / Máx {Math.round(omMax)}°C</span>
                      </div>
                    )}
                  </div>
                );
              };

              return (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E5E5] dark:border-[#233354] pb-3">
                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                      Previsão dos Próximos Dias ({diasResumo.length || 7} Dias à Frente)
                    </h2>
                    {boletimMeta?.periodo && (
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                        {boletimMeta.periodo}
                      </p>
                    )}
                  </div>

                  {diasResumo.length > 1 && (
                    <div className="flex flex-wrap items-center gap-2">
                      {isCarousel && totalPairs > 1 && (
                        <div className="inline-flex items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                          <button
                            type="button"
                            onClick={() => stepPair(-1)}
                            disabled={!hasPrevPair}
                            aria-label="Par de dias anterior"
                            className="p-1 rounded-md text-[#14213D] dark:text-white hover:bg-white dark:hover:bg-[#14213D] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="px-1.5 text-[11px] font-mono font-semibold text-slate-600 dark:text-[#E5E5E5]/85 tabular-nums whitespace-nowrap">
                            {formatPairLabel(pairStart)}
                          </span>
                          <button
                            type="button"
                            onClick={() => stepPair(1)}
                            disabled={!hasNextPair}
                            aria-label="Próximo par de dias"
                            className="p-1 rounded-md text-[#14213D] dark:text-white hover:bg-white dark:hover:bg-[#14213D] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                        <button
                          type="button"
                          onClick={() => setForecastViewMode('carousel')}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            isCarousel
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                              : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                          }`}
                        >
                          2 em 2 dias
                        </button>
                        <button
                          type="button"
                          onClick={() => setForecastViewMode('all')}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            !isCarousel
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                              : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                          }`}
                        >
                          Ver todos ({diasResumo.length})
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {diasResumo.length > 0 ? (
                  isCarousel ? (
                    <div
                      className="space-y-3 outline-hidden"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowRight') {
                          e.preventDefault();
                          stepPair(1);
                        } else if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          stepPair(-1);
                        }
                      }}
                      onTouchStart={(e) => {
                        const t = e.touches[0];
                        if (t) forecastTouchStartRef.current = { x: t.clientX, y: t.clientY };
                      }}
                      onTouchEnd={(e) => {
                        const start = forecastTouchStartRef.current;
                        forecastTouchStartRef.current = null;
                        const t = e.changedTouches[0];
                        if (!start || !t) return;
                        const dx = t.clientX - start.x;
                        const dy = t.clientY - start.y;
                        if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.2) {
                          if (dx < 0) stepPair(1);
                          else stepPair(-1);
                        }
                      }}
                    >
                      {/* Cards resumo interativos dos próximos dias (scroll horizontal + seleção sincronizada) */}
                      {(() => {
                        const cardModels = buildDailyForecastCardModels(
                          diasResumo,
                          (boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia,
                          openMeteo?.daily?.temperature_2m_min,
                          openMeteo?.daily?.temperature_2m_max,
                          formatForecastDayChipMeta,
                          boletimOficial
                        );
                        return (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                              <span>{cardModels.length} dias exibidos ({cardModels[0]?.shortDate} a {cardModels[cardModels.length - 1]?.shortDate})</span>
                              <span className="text-[#C2410C] dark:text-[#FFA06B]">← Role p/ o lado p/ ver todos →</span>
                            </div>
                            <div
                              ref={forecastStripRef}
                              className="flex items-stretch gap-2.5 overflow-x-auto pb-2.5 scrollbar-thin snap-x snap-mandatory"
                            >
                            {cardModels.map((card) => {
                              const isInPair = card.idx >= pairStart && card.idx <= pairStart + 1;
                              return (
                                <button
                                  key={card.diaRaw || card.idx}
                                  ref={(el) => {
                                    forecastCardRefs.current[card.idx] = el;
                                  }}
                                  type="button"
                                  onClick={() => setForecastDayIdx(card.idx)}
                                  aria-pressed={isInPair}
                                  title={`${card.diaRaw}${card.alertTitle ? ` — ${card.alertTitle}` : ''}`}
                                  className={`snap-start min-w-[140px] sm:min-w-[148px] shrink-0 p-3 rounded-xl border text-left flex flex-col justify-between gap-2.5 transition-all cursor-pointer ${
                                    isInPair
                                      ? 'bg-white dark:bg-[#13203d] border-[#FF8244] ring-1 ring-[#FF8244]/40 shadow-sm'
                                      : 'bg-[#F8FAFC] dark:bg-[#0D162B] border-slate-200/90 dark:border-[#233354] hover:border-[#FF8244]/60 hover:bg-white dark:hover:bg-[#13203d]/85'
                                  }`}
                                >
                                  {/* Topo: Dia + Data | Alerta + Probabilidade */}
                                  <div className="flex items-start justify-between gap-1.5">
                                    <div className="min-w-0">
                                      <div
                                        className={`font-display text-sm font-bold leading-none ${
                                          card.isToday || isInPair
                                            ? 'text-[#FF8244]'
                                            : 'text-[#14213D] dark:text-white'
                                        }`}
                                      >
                                        {card.shortWeek}
                                      </div>
                                      <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 mt-1 block leading-none whitespace-nowrap">
                                        {card.shortDate}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {card.hasAlert && (
                                        <span
                                          className="inline-flex items-center justify-center text-[#FF8244]"
                                          title={card.alertTitle || 'Atenção meteorológica'}
                                        >
                                          <AlertTriangle className="w-3.5 h-3.5" />
                                        </span>
                                      )}
                                      {card.rainProb !== null && (
                                        <span className="inline-flex items-center gap-0.5 text-[10.5px] font-mono font-semibold text-sky-600 dark:text-sky-400 tabular-nums whitespace-nowrap">
                                          <Droplets className="w-3 h-3 shrink-0" />
                                          {card.rainProb}%
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {/* Meio: Ícone de condição + chuva prevista */}
                                  <div className="flex items-center justify-between gap-2">
                                    <ForecastWeatherIcon kind={card.iconKind} />
                                    <span className="text-xs font-mono font-semibold text-slate-700 dark:text-[#E5E5E5]/90 tabular-nums whitespace-nowrap">
                                      {card.rainMmLabel}
                                    </span>
                                  </div>

                                  {/* Micro-pilares: Rajada e Mar na Orla */}
                                  {(card.gustLabel || card.waveLabel) && (
                                    <div className="flex items-center justify-between gap-1.5 text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-none whitespace-nowrap">
                                      {card.gustLabel ? (
                                        <span className="inline-flex items-center gap-1">
                                          <Wind className="w-2.5 h-2.5 text-[#FF8244] shrink-0" />
                                          {card.gustLabel}
                                        </span>
                                      ) : (
                                        <span />
                                      )}
                                      {card.waveLabel && (
                                        <span className="inline-flex items-center gap-1">
                                          <Waves className="w-2.5 h-2.5 text-sky-500 dark:text-sky-400 shrink-0" />
                                          {card.waveLabel}
                                        </span>
                                      )}
                                    </div>
                                  )}

                                  {/* Rodapé: Mín/Máx + Barra térmica proporcional */}
                                  <div className="space-y-1.5 pt-0.5">
                                    <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                                      <span className="text-slate-500 dark:text-[#E5E5E5]/65">
                                        {card.tempMin !== null ? `${card.tempMin}°` : '--'}
                                      </span>
                                      <span className="font-bold text-[#14213D] dark:text-white">
                                        {card.tempMax !== null ? `${card.tempMax}°` : '--'}
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#1E2E4E] relative overflow-hidden">
                                      <span
                                        className="absolute top-0 bottom-0 rounded-full"
                                        style={{
                                          left: `${card.barLeftPct}%`,
                                          width: `${card.barWidthPct}%`,
                                          background:
                                            'linear-gradient(90deg, #38BDF8 0%, #F59E0B 55%, #FF8244 100%)',
                                        }}
                                      />
                                    </div>
                                  </div>
                                </button>
                              );
                            })}
                            </div>
                          </div>
                        );
                      })()}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                        {pairDays.map((dItem, pairOffset) => renderDayCard(dItem, pairStart + pairOffset))}
                      </div>

                      {totalPairs > 1 && (
                        <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-2 text-[11px] font-mono">
                          <button
                            type="button"
                            onClick={() => stepPair(-1)}
                            disabled={!hasPrevPair}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-white hover:border-[#FF8244] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                            <span>{hasPrevPair ? formatPairLabel((activePairIdx - 1) * 2) : 'Início'}</span>
                          </button>

                          <div className="flex items-center gap-1.5">
                            {Array.from({ length: totalPairs }).map((_, pIdx) => (
                              <button
                                key={pIdx}
                                type="button"
                                onClick={() => setForecastDayIdx(pIdx * 2)}
                                aria-label={`Ir para dias ${formatPairLabel(pIdx * 2)}`}
                                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                                  pIdx === activePairIdx
                                    ? 'w-5 bg-[#FF8244]'
                                    : 'w-1.5 bg-slate-300 dark:bg-[#233354] hover:bg-slate-400'
                                }`}
                              />
                            ))}
                            <span className="ml-1 text-[10px] text-slate-500 dark:text-[#E5E5E5]/65 hidden sm:inline">
                              {activePairIdx + 1}/{totalPairs}
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() => stepPair(1)}
                            disabled={!hasNextPair}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md border transition-colors cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                              hasNextPair
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                                : 'bg-[#F7F8FA] dark:bg-[#14213D] text-slate-400 border-[#E5E5E5] dark:border-[#233354]'
                            }`}
                          >
                            <span>{hasNextPair ? formatPairLabel((activePairIdx + 1) * 2) : 'Fim'}</span>
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                      {diasResumo.map((d, idx) => renderDayCard(d, idx))}
                    </div>
                  )
                ) : (
                  <div className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                    {openMeteo?.daily?.time?.map((iso, i) => (
                      <div key={iso} className="py-3 flex items-center justify-between text-sm font-mono">
                        <span>{formatDateBr(iso)}</span>
                        <span>Temp. térmica oficial (carregando boletim BR...)</span>
                        <span>
                          {Math.round(openMeteo.daily.temperature_2m_min[i])}° /{' '}
                          <strong className="text-[#FF8244]">{Math.round(openMeteo.daily.temperature_2m_max[i])}°</strong>
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {/* Inspeção Minuciosa de Tempo Severo (Distribuição Geográfica & Impactos) */}
                {boletimMeta?.inspecao_minuciosa_tempo_severo?.dias_inspecionados &&
                  boletimMeta.inspecao_minuciosa_tempo_severo.dias_inspecionados.length > 0 && (
                    <div className="pt-5 border-t border-[#E5E5E5] dark:border-[#233354] space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                            Inspeção Minuciosa de Tempo Severo & Distribuição Geográfica
                          </h3>
                          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                            Detalhamento setorial (Orla, Centro e Zona Rural), comportamento hidrológico e rajadas por dia
                          </p>
                        </div>
                        {boletimMeta.inspecao_minuciosa_tempo_severo.status_geral_badge && (
                          <span className="text-[11px] font-mono font-bold uppercase px-3 py-1 rounded-full bg-[#FF8244]/15 text-[#14213D] dark:text-[#FF8244] border border-[#FF8244]/40">
                            {boletimMeta.inspecao_minuciosa_tempo_severo.status_geral_badge}
                          </span>
                        )}
                      </div>

                      <div className="space-y-4">
                        {boletimMeta.inspecao_minuciosa_tempo_severo.dias_inspecionados.slice(0, 3).map((ins, i) => (
                          <div
                            key={ins.data_iso || i}
                            className="p-4 sm:p-5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-display text-sm font-semibold text-[#14213D] dark:text-white">
                                {ins.dia_semana} · {ins.data_br}
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                                {ins.alerta_rotulo && (
                                  <span className="px-2.5 py-0.5 rounded-full bg-[#FF8244]/15 text-[#14213D] dark:text-[#FF8244] border border-[#FF8244]/40 font-bold inline-flex items-center gap-1">
                                    <AlertTriangle className="w-3 h-3 text-[#FF8244]" />
                                    {ins.alerta_rotulo}
                                  </span>
                                )}
                                {ins.chuva?.faixa_completa_txt && (
                                  <span className="text-[#14213D] dark:text-white font-semibold">
                                    {ins.chuva.faixa_completa_txt}
                                  </span>
                                )}
                              </div>
                            </div>

                            {ins.alerta_riscos && (
                              <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                                {ins.alerta_riscos}
                              </p>
                            )}

                            {ins.chuva?.distribuicao_geografica && (
                              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-1">
                                {Object.values(ins.chuva.distribuicao_geografica).map((setor) => (
                                  <div
                                    key={setor.regiao}
                                    className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1 text-xs"
                                  >
                                    <div className="font-bold text-[#14213D] dark:text-white">{setor.regiao}</div>
                                    <div className="font-mono text-[#14213D] dark:text-[#FF8244] font-bold">
                                      {setor.volume_estimado}
                                    </div>
                                    <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75 leading-snug">
                                      {setor.caracteristica}
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}

                            {(ins.vento?.rotacao || ins.chuva?.hidrologia_jundia?.diagnostico) && (
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
                                {ins.vento?.rotacao && (
                                  <div className="p-3 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                                    <div className="font-semibold text-[#14213D] dark:text-white">
                                      Vento: {ins.vento.rajada_faixa || ''} ({ins.vento.horario_pico || ''})
                                    </div>
                                    <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
                                      {ins.vento.rotacao}
                                      {ins.vento.impacto_infraestrutura ? ` · ${ins.vento.impacto_infraestrutura}` : ''}
                                    </div>
                                  </div>
                                )}
                                {ins.chuva?.hidrologia_jundia?.diagnostico && (
                                  <div className="p-3 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                                    <div className="font-semibold text-[#14213D] dark:text-white">
                                      Rio Jundiá: {ins.chuva.hidrologia_jundia.cota_atual_m} m ({ins.chuva.hidrologia_jundia.status})
                                    </div>
                                    <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
                                      {ins.chuva.hidrologia_jundia.diagnostico}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
              </section>
              );
            })()}

            {showSub('sinotico') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="border-b border-[#E5E5E5] dark:border-[#233354] pb-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white">
                      Panorama Sinótico Geral
                    </h2>
                    {boletimMeta?.periodo && (
                      <span className="text-[11px] font-mono font-bold px-3 py-1 rounded-full border bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] border-[#E5E5E5] dark:border-[#233354]">
                        {boletimMeta.periodo}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 mt-1.5 leading-relaxed">
                    Diagnóstico sinótico e termodinâmico da troposfera, modelagem numérica de mesoescala (ECMWF/GFS/COSMO), hidrometeorologia da Bacia do Rio Jundiá e oceanografia costeira (Análise Sinótica INMET 00Z/12Z)
                  </p>
                </div>

                {boletimMeta?.sinopse_geral ? (
                  <div className="space-y-4">
                    {boletimMeta.sinopse_geral.split('\n\n')
                      .filter((p) => p.trim())
                      .map((paragrafo, idx) => {
                        const metaCards = [
                          {
                            tag: 'Escoamento & Dinâmica Sinótica',
                            title: 'Configuração Sinótica Regional, Campos de Pressão & Escoamento Troposférico',
                            badgeTech: 'ASAS (1020 hPa) • Cavados em 500 hPa • Advecção de Umidade',
                            icon: Compass,
                          },
                          {
                            tag: 'Termodinâmica & Hidrometeorologia',
                            title: 'Termodinâmica Atmosférica, Instabilidade Convectiva & Resposta Hidrológica do Rio Jundiá',
                            badgeTech: 'Convecção Diurna • Índices CAPE / CINE • Telemetria INEA 2241036',
                            icon: Zap,
                          },
                          {
                            tag: 'Modelagem Numérica & Oceanografia',
                            title: 'Prognóstico Numérico de Mesoescala (ECMWF/GFS), Oceanografia Costeira & Tendência',
                            badgeTech: 'Modelos ECMWF/GFS 12Z • Swell E/SE • Área Delta CHM',
                            icon: Waves,
                          },
                        ];
                        const metaItem = metaCards[idx] || {
                          tag: `Tópico ${idx + 1}`,
                          title: `Diagnóstico Técnico — Setor ${idx + 1}`,
                          badgeTech: 'Telemetria Municipal',
                          icon: Activity,
                        };
                        const IconComponent = metaItem.icon;
                        return (
                          <div
                            key={idx}
                            className="p-4 sm:p-5 rounded-xl border border-l-4 border-l-[#14213D] dark:border-l-[#FF8244] bg-white dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] shadow-xs space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E5E5E5] dark:border-[#233354]">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[10.5px] font-mono font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full border inline-flex items-center gap-1.5 bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border-[#E5E5E5] dark:border-[#233354]">
                                  <IconComponent className="w-3.5 h-3.5 text-[#FF8244]" />
                                  {metaItem.tag}
                                </span>
                                <h3 className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white">
                                  {metaItem.title}
                                </h3>
                              </div>
                              <span className="text-[10.5px] font-mono px-2.5 py-0.5 rounded-full border bg-[#F7F8FA] dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/70 border-[#E5E5E5] dark:border-[#233354]">
                                {metaItem.badgeTech}
                              </span>
                            </div>
                            <p className="text-xs sm:text-sm text-slate-700 dark:text-[#E5E5E5]/90 leading-relaxed text-justify">
                              {paragrafo}
                            </p>
                          </div>
                        );
                      })}
                  </div>
                ) : (
                  <p className="text-sm text-slate-700 dark:text-[#E5E5E5]/90 leading-relaxed">
                    Carregando diagnóstico sinótico oficial...
                  </p>
                )}

                {boletimMeta?.glossario && boletimMeta.glossario.length > 0 && (
                  <div className="pt-4 border-t border-[#E5E5E5] dark:border-[#233354] space-y-3">
                    <h3 className="font-display text-sm font-semibold text-[#14213D] dark:text-white">
                      Glossário Técnico Meteorológico
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      {boletimMeta.glossario.map((g) => (
                        <div
                          key={g.termo}
                          className="p-3.5 rounded-lg border space-y-1 text-xs bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]"
                        >
                          <div className="font-semibold text-[#14213D] dark:text-[#FF8244]">{g.termo}</div>
                          <div className="text-slate-600 dark:text-[#E5E5E5]/80 leading-snug">{g.def}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {showSub('plancon') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white">
                        Limiares de Chuva & Impactos — PLANCON Rio das Ostras
                      </h2>
                      <span className="text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                        PLANCON {PLANCON_META.versao} · Atualizado {PLANCON_META.atualizacao}
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                      {PLANCON_META.cobrade} · {PLANCON_META.baseLegal} · {PLANCON_META.orgao}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={PLANCON_PDF_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
                    >
                      Baixar PLANCON 5.0 (PDF Oficial · {PLANCON_META.paginas} pág.) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                    </a>
                    <a
                      href={PLANCON_EL_NINO_PDF_URL}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors"
                    >
                      PLANCON El Niño (PDF) <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                    </a>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                  {(
                    [
                      { id: 'limiares', label: 'Limiares Hidrológicos & Geológicos' },
                      { id: 'bairros', label: 'Bairros & Setorização de Risco' },
                      { id: 'niveis', label: 'Riscos (R1–R4) & Níveis (I–V)' },
                      { id: 'resposta', label: 'Protocolos & Estrutura Municipal' },
                      { id: 'elnino', label: 'Riscos El Niño (2026/2027)' },
                    ] as { id: PlanconSubTab; label: string }[]
                  ).map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setPlanconTab(t.id)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                        planconTab === t.id
                          ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                          : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white font-medium'
                      }`}
                    >
                      <span>{t.label}</span>
                      {t.id === 'elnino' && (
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-mono uppercase ${
                            planconTab === t.id
                              ? 'bg-white/15 dark:bg-black/15 text-current'
                              : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]'
                          }`}
                        >
                          SUBDEC
                        </span>
                      )}
                    </button>
                  ))}
                </div>

                {planconTab === 'limiares' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                    {PLANCON_LIMIARES.map((l) => {
                      const dotColor = {
                        normal: 'bg-emerald-500',
                        observacao: 'bg-yellow-400',
                        atencao: 'bg-[#FF8244]',
                        alerta: 'bg-rose-500',
                        maximo: 'bg-fuchsia-500',
                      }[l.tone];

                      return (
                        <div
                          key={l.nivel}
                          className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between space-y-2.5"
                        >
                          <div className="space-y-2.5">
                            <div className="flex items-center gap-2">
                              <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`} />
                              <span className="text-xs font-semibold text-[#14213D] dark:text-white">{l.nivel}</span>
                            </div>
                            <div className="space-y-1 rounded-md bg-white dark:bg-[#14213D]/60 p-2 border border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-[11px] font-mono">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/65">Hidrológico: </span>
                                <strong className="text-[#FF8244]">{l.hidrologico}</strong>
                              </div>
                              <div className="text-[11px] font-mono">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/65">Geológico: </span>
                                <strong className="text-[#14213D] dark:text-white">{l.geologico}</strong>
                              </div>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">{l.impacto}</p>
                          </div>
                          <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                            {l.acao}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {planconTab === 'bairros' && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {PLANCON_AREAS_VULNERAVEIS.map((cat) => (
                        <div
                          key={cat.categoria}
                          className="p-5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3"
                        >
                          <div>
                            <div className="font-display text-sm font-semibold text-[#14213D] dark:text-[#FF8244]">
                              {cat.categoria}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 mt-0.5">
                              {cat.cobrade}
                            </div>
                          </div>
                          <div className="space-y-2.5 pt-1 border-t border-[#E5E5E5] dark:border-[#233354]">
                            {cat.locais.map((loc) => (
                              <div key={loc.titulo} className="text-xs">
                                <div className="font-semibold text-[#14213D] dark:text-white">{loc.titulo}</div>
                                <div className="text-slate-600 dark:text-[#E5E5E5]/80 mt-0.5">{loc.descricao}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>

                    {boletimMeta?.impactos_bairros && boletimMeta.impactos_bairros.length > 0 && (
                      <div className="pt-4 border-t border-[#E5E5E5] dark:border-[#233354] space-y-3">
                        <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                          Impactos Operacionais por Setor / Bairro
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                          {boletimMeta.impactos_bairros.map((ib) => (
                            <div
                              key={ib.setor}
                              className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-xs sm:text-sm text-[#14213D] dark:text-white">{ib.setor}</span>
                                <span className="font-mono text-xs text-[#FF8244]">
                                  {ib.risco_sab} · {ib.risco_dom} · {ib.risco_seg}
                                </span>
                              </div>
                              <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80">{ib.impactos}</p>
                              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">{ib.acoes}</p>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {planconTab === 'niveis' && (
                  <div className="space-y-6">
                    <div className="space-y-3">
                      <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-[#14213D] dark:text-[#FF8244]">
                        Classificação dos Níveis de Risco das Áreas (R1 a R4 · Seção 6)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        {PLANCON_NIVEIS_RISCO.map((r) => {
                          const dotColor = {
                            baixo: 'bg-emerald-500',
                            medio: 'bg-yellow-400',
                            alto: 'bg-[#FF8244]',
                            muito_alto: 'bg-rose-500',
                          }[r.tone];
                          return (
                            <div
                              key={r.codigo}
                              className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between space-y-2"
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-2">
                                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`} />
                                  <div className="font-display text-xs sm:text-sm font-semibold text-[#14213D] dark:text-white">{r.codigo}</div>
                                </div>
                                <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{r.descricao}</p>
                              </div>
                              <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                {r.acoes}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-3 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                      <h3 className="font-display text-sm font-semibold uppercase tracking-wide text-[#14213D] dark:text-[#FF8244]">
                        Níveis Operacionais da Defesa Civil (I a V · Seção 6.1 &amp; Tabela 7)
                      </h3>
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3.5">
                        {PLANCON_NIVEIS_OPERACIONAIS.map((n) => {
                          const dotColor = {
                            normal: 'bg-emerald-500',
                            observacao: 'bg-yellow-400',
                            atencao: 'bg-[#FF8244]',
                            alerta: 'bg-rose-500',
                            maximo: 'bg-fuchsia-500',
                          }[n.tone];
                          return (
                            <div
                              key={n.codigo}
                              className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between space-y-2"
                            >
                              <div className="space-y-1.5">
                                <div className="flex items-center gap-2">
                                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`} />
                                  <div className="font-display text-xs sm:text-sm font-semibold text-[#14213D] dark:text-white">{n.codigo}</div>
                                </div>
                                <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{n.descricao}</p>
                              </div>
                              <div className="pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] font-mono text-[11px] text-[#FF8244]">
                                {n.resumoTabela7}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {planconTab === 'resposta' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {PLANCON_RESPOSTA_MUNICIPAL.map((r) => (
                      <div
                        key={r.titulo}
                        className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5"
                      >
                        <div className="font-display text-sm font-semibold text-[#14213D] dark:text-[#FF8244]">
                          {r.titulo}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{r.descricao}</p>
                      </div>
                    ))}
                  </div>
                )}

                {planconTab === 'elnino' && (
                  <div className="space-y-6">
                    {/* Cabeçalho Oficial & Comportamento do El Niño */}
                    <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center gap-2">
                            {PLANCON_EL_NINO.badges.map((b, i) => (
                              <span
                                key={b}
                                className={`text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded border ${
                                  i === 0
                                    ? 'bg-[#14213D] text-white border-[#14213D] dark:bg-[#FF8244] dark:text-[#000000] dark:border-[#FF8244]'
                                    : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354]'
                                }`}
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                          <h3 className="font-display text-base sm:text-lg font-semibold text-[#14213D] dark:text-white pt-1">
                            {PLANCON_EL_NINO.titulo}
                          </h3>
                          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75">
                            {PLANCON_EL_NINO.subtitulo}
                          </p>
                        </div>

                        <a
                          href={PLANCON_EL_NINO_PDF_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white hover:border-[#FF8244] shrink-0 transition-colors"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244]" />
                          Baixar PLANCON El Niño (PDF Oficial 64 pág.)
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>

                      <div className="p-4 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5 text-xs">
                        <div className="flex items-center gap-2 font-semibold text-[#14213D] dark:text-white">
                          <AlertTriangle className="w-4 h-4 text-[#FF8244] shrink-0" />
                          <span>{PLANCON_EL_NINO.comportamentoTitulo}</span>
                        </div>
                        <p className="text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed text-justify">
                          {PLANCON_EL_NINO.resumo}
                        </p>
                      </div>
                    </div>

                    {/* Os 4 Principais Riscos Mapeados (COBRADE) */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                          <ShieldAlert className="w-4 h-4 text-[#FF8244]" />
                          <span>Os 4 Principais Riscos Mapeados em Rio das Ostras (Classificação COBRADE)</span>
                        </h4>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 hidden sm:inline">
                          Pág. 9 do PLANCON
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {PLANCON_EL_NINO.riscosCobrade.map((r) => (
                          <div
                            key={r.codigo}
                            className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between space-y-3"
                          >
                            <div className="space-y-2">
                              <span className="inline-block text-[10px] font-mono font-semibold uppercase px-2 py-0.5 rounded bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/80 border border-[#E5E5E5] dark:border-[#233354]">
                                {r.codigo}
                              </span>
                              <div className="font-display text-sm font-semibold text-[#14213D] dark:text-white leading-snug">
                                {r.titulo}
                              </div>
                              <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                                {r.resumo}
                              </p>
                              <ul className="space-y-1.5 pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 leading-snug">
                                {r.bullets.map((b) => (
                                  <li key={b}>• {b}</li>
                                ))}
                              </ul>
                            </div>
                            <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono font-semibold text-[#FF8244]">
                              {r.gatilho}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Matriz Operacional dos Níveis de Alerta do GAE / SUBDEC */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                          <Gauge className="w-4 h-4 text-[#FF8244]" />
                          <span>Matriz Operacional dos Níveis de Alerta do GAE / SUBDEC</span>
                        </h4>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 hidden sm:inline">
                          Págs. 22-24, 32 e 43 do PLANCON
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                        {PLANCON_EL_NINO.matrizAlertaGae.map((m) => {
                          const dotColor = {
                            emerald: 'bg-emerald-500',
                            amber: 'bg-amber-400',
                            orange: 'bg-[#FF8244]',
                            red: 'bg-rose-500',
                            purple: 'bg-rose-600',
                          }[m.cor];

                          return (
                            <div
                              key={m.nivel}
                              className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between space-y-2.5"
                            >
                              <div className="space-y-2">
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#14213D] dark:text-white">
                                    <span className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                                    {m.nivel}
                                  </span>
                                  <span className="text-[11px] font-mono font-semibold text-slate-500 dark:text-[#E5E5E5]/70">
                                    {m.status}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-[#14213D] dark:text-[#E5E5E5] space-y-0.5 pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354]">
                                  <div>• Temp: {m.temp}</div>
                                  <div>• URA: {m.ura}</div>
                                  <div>• Vento: {m.vento}</div>
                                </div>
                                <p className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] leading-snug">
                                  {m.descricao}
                                </p>
                              </div>
                              <div className="pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] text-[10px] font-mono font-semibold text-[#FF8244]">
                                {m.acao}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Protocolos Integrados das Secretarias Municipais (SIMDEC) */}
                    <div className="space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                          <Flame className="w-4 h-4 text-[#FF8244]" />
                          <span>Protocolos Integrados das Secretarias Municipais (SIMDEC)</span>
                        </h4>
                        <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 hidden sm:inline">
                          Ações Articuladas
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                        {PLANCON_EL_NINO.protocolosSimdec.map((p) => (
                          <div
                            key={p.orgao}
                            className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                          >
                            <div className="text-xs font-semibold uppercase text-[#14213D] dark:text-[#FF8244]">
                              {p.orgao}
                            </div>
                            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                              {p.descricao}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Guia Rápido de Autoproteção do Cidadão */}
                    <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                      <h4 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                        <Check className="w-4 h-4 text-[#FF8244]" />
                        <span>Guia Rápido de Autoproteção do Cidadão (Recomendações da Defesa Civil)</span>
                      </h4>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        {PLANCON_EL_NINO.guiaAutoprotecao.map((g) => (
                          <div
                            key={g.titulo}
                            className="p-4 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                          >
                            <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                              {g.titulo}
                            </div>
                            <ul className="space-y-1 text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-snug">
                              {g.itens.map((item) => (
                                <li key={item}>• {item}</li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Canais de Emergência & Cadastro SMS 40199 */}
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-4 text-xs">
                      <div className="flex items-center gap-2.5">
                        <Phone className="w-4 h-4 text-[#FF8244] shrink-0" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">
                            Canais de Emergência e Alerta da Defesa Civil:
                          </div>
                          <div className="text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                            Plantão municipal 24h para atendimento imediato de ocorrências
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        <a href="tel:199" className="px-2.5 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-semibold text-[#14213D] dark:text-white transition-colors">
                          Defesa Civil: 199
                        </a>
                        <a href="tel:193" className="px-2.5 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-semibold text-[#14213D] dark:text-white transition-colors">
                          Bombeiros: 193
                        </a>
                        <a href="tel:192" className="px-2.5 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-semibold text-[#14213D] dark:text-white transition-colors">
                          SAMU: 192
                        </a>
                        <a href="tel:153" className="px-2.5 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-semibold text-[#14213D] dark:text-white transition-colors">
                          Guarda Civil: 153
                        </a>
                        <span className="px-2.5 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white">
                          SMS Alerta Grátis: <strong className="text-[#FF8244]">Envie CEP para 40199</strong>
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* ================= ABA 2: ACUMULADOS CHUVA ================= */}
        {activeTab === 'chuva' && (
          <div className="space-y-6">
            {/* Sub-aba 1: Resumo & KPIs */}
            {showSub('resumo') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                      Resumo Pluviométrico & Telemetria Municipal
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                      {pageFreshness.text} · Período: {rainRangeMode === 'custom' ? customPeriodLabel : `${rainHorizonHours}h`}
                    </p>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      aqui você acompanha quanto realmente choveu nos pluviômetros dos bairros de Rio das Ostras nas últimas horas.
                    </p>
                  </div>

                  {/* Ações Rápidas: Imagens Oficiais para Redes Sociais */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={openChuvaCardModal}
                      className="flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium transition cursor-pointer bg-[#F7F8FA] hover:bg-slate-200 dark:bg-[#0B1324] dark:hover:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] shadow-2xs active:scale-95"
                      title="Exportar imagem oficial de Acumulados de Chuva para Instagram / WhatsApp"
                    >
                      <CloudRain className="w-3.5 h-3.5 text-[#FF8244]" />
                      <span>Card de Chuva</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => (window as any).openSocialModalVento?.()}
                      className="flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium transition cursor-pointer bg-[#F7F8FA] hover:bg-slate-200 dark:bg-[#0B1324] dark:hover:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] shadow-2xs active:scale-95"
                      title="Exportar imagem oficial dos Maiores Ventos e Rajadas para Instagram / WhatsApp"
                    >
                      <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
                      <span>Card Ventos & Rajadas</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => (window as any).openSocialModalTempoAgora?.()}
                      className="flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-medium transition cursor-pointer bg-[#F7F8FA] hover:bg-slate-200 dark:bg-[#0B1324] dark:hover:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] shadow-2xs active:scale-95"
                      title="Exportar imagem oficial do Tempo Agora para Instagram / WhatsApp"
                    >
                      <SunMedium className="w-3.5 h-3.5 text-[#FF8244]" />
                      <span>Card Tempo Agora</span>
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                    {[1, 4, 12, 24, 36, 48, 96].map((h) => (
                      <button
                        key={h}
                        onClick={() => selectRainHorizon(h)}
                        className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                          isHorizonActive(h)
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                        }`}
                      >
                        {h}h
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => applyCustomPeriodPreset()}
                      className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                        rainRangeMode === 'custom'
                          ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                          : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                      }`}
                      title="Selecionar data e hora inicial e final específicas (BRT)"
                    >
                      <Calendar className="w-3 h-3" />
                      <span>Período</span>
                    </button>
                  </div>
                </div>

                {rainRangeMode === 'custom' && renderCustomPeriodPicker()}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                      Média Municipal ({activeRainPeriodLabel})
                    </div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-1.5 tabular-nums">
                      {rainHorizonStats.avg !== null ? `${rainHorizonStats.avg.toFixed(1)} mm` : '--'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 mt-1">
                      Média ponderada nos bairros
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                      Maior Acumulado ({activeRainPeriodLabel})
                    </div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#FF8244] mt-1.5 tabular-nums">
                      {rainHorizonStats.maxVal !== null ? `${rainHorizonStats.maxVal.toFixed(1)} mm` : '--'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 mt-1 truncate" title={rainHorizonStats.maxName}>
                      {rainHorizonStats.maxName}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">Cota do Rio Jundiá</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-1.5 tabular-nums">
                      {acumulados?.resumo.rio_jundia_cota || '--'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 mt-1">
                      {acumulados ? `${acumulados.resumo.rio_jundia_status} · Calha em ${acumulados.resumo.rio_jundia_pct.toFixed(0)}%` : ''}
                    </div>
                  </div>

                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">Pontos Monitorados</div>
                    <div className="font-mono text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-1.5 tabular-nums">
                      {acumulados ? `${acumulados.total_estacoes} Pontos` : '--'}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65 mt-1">
                      {acumulados
                        ? `${acumulados.estacoes.filter((s) => s.categoria === 'pws').length} WU · ${
                            acumulados.estacoes.filter((s) => s.categoria === 'inea').length
                          } INEA · ${acumulados.estacoes.filter((s) => s.categoria === 'cemaden').length} CEMADEN`
                        : ''}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Sub-aba / Painel Interativo: Calendário Diário de Chuva, Vento & Rajadas */}
            {showSub('calendario') && (
              <HistoricoCalendarSection
                historico={historico}
                acumulados={acumulados}
                liveWindRose={liveWindRose}
                selectedIso={selectedCalendarIso}
                onSelectIso={setSelectedCalendarIso}
                darkTheme={isDark}
                siteBase={SITE_BASE}
                onRefreshLive={() => {
                  runLiveStationsRefresh(false, true);
                  refreshHistoricoIfNeeded(true);
                }}
                isRefreshingLive={syncing}
              />
            )}

            {/* Seção Oficial: Exportar Imagens de Acumulados de Chuva e Vento */}
            {showSub('resumo') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 sm:p-6 space-y-4 shadow-xs">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#E5E5E5] dark:border-[#233354] pb-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#FF8244]">
                      <Camera className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white">
                          Exportar Imagens Oficiais para Redes Sociais
                        </h3>
                        <span className="text-[10px] font-mono font-bold uppercase bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354] px-2 py-0.5 rounded-full">
                          Feed (4:5) & Stories (9:16)
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                        Gere e baixe imagens em alta resolução com dados oficiais sincronizados da rede municipal
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Card 1: Imagem de Acumulados de Chuva */}
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xs flex flex-col justify-between space-y-3">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                          <CloudRain className="w-3.5 h-3.5 text-[#FF8244]" />
                          Acumulados de Chuva
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">1080px HD</span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white mt-2">
                        Card Oficial de Acumulados
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                        Ranking completo de chuva das {acumulados?.total_estacoes || 8} estações com barras proporcionais e total do município.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                      <button
                        type="button"
                        onClick={openChuvaCardModal}
                        className="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-[#14213D] hover:bg-[#1c2e54] text-white dark:bg-[#FF8244] dark:hover:bg-[#E66E30] dark:text-[#0B1324] border border-[#14213D] dark:border-[#FF8244] shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Abrir Card de Chuva</span>
                      </button>
                    </div>
                  </div>

                  {/* Card 2: Imagem de Maiores Ventos & Rajadas */}
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xs flex flex-col justify-between space-y-3">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                          <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
                          Ventos & Rajadas
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">1080px HD</span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white mt-2">
                        Card Oficial de Ventos & Rajadas
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                        Maiores ventos e rajadas na orla e bairros, separados da imagem de chuva para postagem oficial.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                      <button
                        type="button"
                        onClick={() => (window as any).openSocialModalVento?.()}
                        className="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-[#14213D] hover:bg-[#1c2e54] text-white dark:bg-[#FF8244] dark:hover:bg-[#E66E30] dark:text-[#0B1324] border border-[#14213D] dark:border-[#FF8244] shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Abrir Card de Vento</span>
                      </button>
                    </div>
                  </div>

                  {/* Card 3: Imagem do Tempo Agora */}
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xs flex flex-col justify-between space-y-3">
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-white dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                          <SunMedium className="w-3.5 h-3.5 text-[#FF8244]" />
                          Tempo Agora
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">1080px HD</span>
                      </div>
                      <h4 className="text-xs sm:text-sm font-bold text-[#14213D] dark:text-white mt-2">
                        Card Oficial do Tempo Agora
                      </h4>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                        Temperatura, sensação térmica, umidade, vento e condições costeiras em tempo real.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                      <button
                        type="button"
                        onClick={() => (window as any).openSocialModalTempoAgora?.()}
                        className="flex-1 py-2 px-3 rounded-lg text-xs font-bold bg-[#14213D] hover:bg-[#1c2e54] text-white dark:bg-[#FF8244] dark:hover:bg-[#E66E30] dark:text-[#0B1324] border border-[#14213D] dark:border-[#FF8244] shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                      >
                        <Camera className="w-3.5 h-3.5" />
                        <span>Abrir Card Tempo Agora</span>
                      </button>
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* Barra Compartilhada de Redes + Horizonte de Tempo para Cards e Tabela */}
            {(showSub('cards') || showSub('tabela')) && (
              <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                    {[
                      { id: 'all', label: `Todas (${acumulados?.estacoes.length || 8})` },
                      { id: 'pws', label: `Weather Underground (${acumulados ? acumulados.estacoes.filter((s) => s.categoria === 'pws').length : 6})` },
                      { id: 'cemaden', label: `CEMADEN PCD (${acumulados ? acumulados.estacoes.filter((s) => s.categoria === 'cemaden').length : 1})` },
                      { id: 'inea', label: `INEA Cheias (${acumulados ? acumulados.estacoes.filter((s) => s.categoria === 'inea').length : 1})` },
                    ].map((tab) => (
                      <button
                        key={tab.id}
                        onClick={() => setNetworkFilter(tab.id as 'all' | 'pws' | 'cemaden' | 'inea')}
                        className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          networkFilter === tab.id
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white font-medium'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2.5 w-full xl:w-auto">
                    <div className="relative flex-1 sm:w-60">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={stationQuery}
                        onChange={(e) => setStationQuery(e.target.value)}
                        placeholder="Filtrar estação ou bairro..."
                        className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#FF8244]"
                      />
                    </div>
                    <button
                      onClick={handleDownloadStationsCsv}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244]" />
                      Exportar CSV
                    </button>
                  </div>
                </div>

                <div className="pt-3.5 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-[#E5E5E5]/80">
                      <Clock className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                      <span>Horizonte:</span>
                    </span>

                    <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                      {[1, 4, 12, 24, 36, 48, 96].map((h) => (
                        <button
                          key={h}
                          onClick={() => selectRainHorizon(h)}
                          className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            isHorizonActive(h)
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                              : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                          }`}
                        >
                          {h}h
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => applyCustomPeriodPreset()}
                        className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors cursor-pointer whitespace-nowrap inline-flex items-center gap-1 ${
                          rainRangeMode === 'custom'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                        }`}
                        title="Selecionar data e hora inicial e final específicas (BRT)"
                      >
                        <Calendar className="w-3 h-3" />
                        <span>Período</span>
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                      <span>Outro:</span>
                      <input
                        type="number"
                        min={1}
                        max={96}
                        value={rainHorizonInput}
                        onChange={(e) => {
                          const raw = e.target.value;
                          setRainHorizonInput(raw);
                          const v = parseInt(raw, 10);
                          if (!isNaN(v) && v >= 1) {
                            setRainRangeMode('horizon');
                            setRainHorizonHours(Math.min(96, v));
                          }
                        }}
                        onBlur={() => { if (rainRangeMode === 'horizon') selectRainHorizon(parseInt(rainHorizonInput, 10) || 24); }}
                        aria-label="Horizonte de tempo personalizado em horas"
                        className="w-14 px-2 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] font-mono font-semibold text-center text-[#14213D] dark:text-white focus:outline-none focus:ring-1 focus:ring-[#FF8244]"
                      />
                      <span className="font-mono">h</span>
                    </label>
                  </div>

                  <div className="text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                    Ordenado por <span className="font-semibold text-[#14213D] dark:text-white">{activeRainPeriodLabel}</span>
                  </div>
                </div>

                {rainRangeMode === 'custom' && renderCustomPeriodPicker()}
              </div>
            )}

            {/* Sub-aba 2: 8 Estações da Rede — Cards Minimalistas */}
            {showSub('cards') && (
              <section className="space-y-4 min-w-0 w-full">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                      Estações da Rede Municipal & Entorno
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                      Acumulados ordenados {rainRangeMode === 'custom' ? `pelo período ${customPeriodLabel}` : `pelo horizonte de ${rainHorizonHours}h`} · {filteredStations.length} estações exibidas
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {filteredStations.map((st, idx) => {
                    const isOnline = st.online !== false;
                    const isInea = st.categoria === 'inea';
                    const rankNum = rainRangeMode === 'custom' ? (isInea ? null : idx + 1) : (st.ranking ?? (isInea ? null : idx + 1));
                    const selectedRain = getEffectiveStationRain(st);
                    const isStandardHorizon = [1, 4, 12, 24, 36, 48, 96].includes(rainHorizonHours);
                    const formatMm = (v: number | null | undefined) =>
                      v !== null && v !== undefined ? `${Number(v).toFixed(1).replace('.', ',')} mm` : '--';
                    const formatNum1 = (v: number | null | undefined, suffix: string) =>
                      v !== null && v !== undefined ? `${Number(v).toFixed(1).replace('.', ',')}${suffix}` : '--';

                    const shortClock = (() => {
                      const raw = st.ultima_leitura || '';
                      const m = raw.match(/(\d{2}:\d{2})/);
                      return m ? m[1] : '';
                    })();

                    const extLinkLabel =
                      st.categoria === 'pws'
                        ? 'Ver no Weather Underground'
                        : st.categoria === 'cemaden'
                          ? 'Ver Gráfico no CEMADEN'
                          : st.categoria === 'inea'
                            ? 'Ver no Alerta de Cheias'
                            : 'Abrir Dashboard';

                    const hasRealTimePws =
                      !isInea &&
                      isOnline &&
                      ((st.temp_atual !== null && st.temp_atual !== undefined) ||
                        (st.vento_atual !== null && st.vento_atual !== undefined));

                    const chHoje = st.chuva_hoje ?? 0;
                    const chuvaTaxa = st.chuva_taxa_atual ?? 0;
                    const rainValForRank = getEffectiveStationRain(st) ?? 0;
                    const showTopBadge = !isInea && isOnline && rankNum === 1 && rainValForRank > 0;

                    const nivelRioStr = st.nivel_rio || rj?.nivel_rio || '--';
                    const cotaTransbordoStr = st.cota_transbordo || rj?.cota_transbordo || '2,84 m';
                    const cotaAtencaoStr = st.cota_atencao || rj?.cota_atencao || '1,99 m';
                    const cotaAlertaStr = st.cota_alerta || rj?.cota_alerta || '2,27 m';
                    const calhaPct = st.alerta_maximo_pct ?? rj?.alerta_maximo_pct ?? 46;
                    const statusRioStr = st.status_rio || rj?.status_rio || 'VIGILÂNCIA';
                    const tendenciaRioStr = st.tendencia_rio || rj?.tendencia_rio || 'Estável';
                    const pluvio24 = st.chuva_pluvio_24h ?? rj?.chuva_pluvio_24h;
                    const pluvio96 = st.chuva_pluvio_96h ?? rj?.chuva_pluvio_96h;

                    const ventoMaxHoje = st.vento_max_hoje ?? st.vento_max_24h ?? st.vento_atual;
                    const rajadaMaxHoje = st.rajada_max_hoje ?? st.rajada_max_24h ?? st.rajada_atual ?? st.vento_atual;

                    return (
                      <article
                        key={st.codigo}
                        className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 flex flex-col justify-between gap-4"
                      >
                        <div className="space-y-3.5">
                          {/* Cabeçalho limpo: Ranking/Categoria + Código/Rede + Ponto de Status */}
                          <div className="flex items-center justify-between gap-2">
                            <div className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 truncate">
                              {isInea ? (
                                <span className="font-semibold text-[#14213D] dark:text-[#FF8244]">NÍVEL DO RIO</span>
                              ) : (
                                <span className={showTopBadge ? 'font-semibold text-[#FF8244]' : 'font-semibold text-[#14213D] dark:text-white'}>
                                  #{rankNum}
                                  {showTopBadge ? ' MAIOR VOLUME' : ''}
                                </span>
                              )}
                              <span> · {st.codigo} · {st.rede}</span>
                            </div>

                            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 shrink-0">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${
                                  isOnline ? 'bg-emerald-500' : 'bg-rose-500'
                                }`}
                              />
                              {isOnline ? 'Ativa' : 'Offline'}
                            </span>
                          </div>

                          {/* Identificação da Estação */}
                          <div>
                            <h3 className="font-display text-sm font-semibold text-[#14213D] dark:text-white leading-snug">
                              {st.nome}
                            </h3>
                            <div className="flex items-center gap-1 text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                              <MapPin className="w-3 h-3 text-[#FF8244] shrink-0" />
                              <span>{st.bairro || 'Rio das Ostras'}</span>
                            </div>
                          </div>

                          {isInea ? (
                            /* Bloco Hidrológico INEA Minimalista */
                            <div className="space-y-3 pt-3 border-t border-[#E5E5E5] dark:border-[#233354]">
                              <div className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-[11px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                                    Cota Atual do Rio
                                  </span>
                                  <span className="text-xl font-mono font-semibold text-[#14213D] dark:text-white tabular-nums">
                                    {nivelRioStr}
                                  </span>
                                </div>

                                <div className="space-y-1">
                                  <div className="flex justify-between text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/75">
                                    <span>Ocupação: <strong className="text-[#14213D] dark:text-white">{calhaPct}%</strong></span>
                                    <span>Transbordo: <strong className="text-[#14213D] dark:text-white">{cotaTransbordoStr}</strong></span>
                                  </div>
                                  <div className="w-full h-1.5 rounded-full bg-[#E5E5E5] dark:bg-[#233354] overflow-hidden">
                                    <div
                                      className="h-full bg-[#14213D] dark:bg-[#FF8244] rounded-full"
                                      style={{ width: `${Math.min(100, Math.max(2, calhaPct))}%` }}
                                    />
                                  </div>
                                </div>

                                <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/75">
                                  <span>Atenção: {cotaAtencaoStr} · Alerta: {cotaAlertaStr}</span>
                                  <span className="font-semibold text-[#14213D] dark:text-[#FF8244] uppercase">
                                    {statusRioStr} · {tendenciaRioStr}
                                  </span>
                                </div>

                                {(rainRangeMode === 'custom' ||
                                  (pluvio24 !== undefined && pluvio24 !== null) ||
                                  (pluvio96 !== undefined && pluvio96 !== null)) && (
                                  <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/75">
                                    {rainRangeMode === 'custom' && (
                                      <span>Período: <strong className="text-[#FF8244]">{formatMm(selectedRain)}</strong></span>
                                    )}
                                    <span>Pluviômetro 24h: <strong className="text-[#14213D] dark:text-white">{formatMm(pluvio24)}</strong></span>
                                    <span>96h: <strong className="text-[#14213D] dark:text-white">{formatMm(pluvio96)}</strong></span>
                                  </div>
                                )}
                              </div>

                              <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 leading-relaxed">
                                Monitoramento fluvial contínuo em metros (m), sem interferência no ranking pluviométrico.
                              </p>
                            </div>
                          ) : (
                            /* Corpo Pluviométrico Minimalista */
                            <div className="space-y-3 pt-3 border-t border-[#E5E5E5] dark:border-[#233354]">
                              {(rainRangeMode === 'custom' || !isStandardHorizon) && (
                                <div className="flex items-center justify-between gap-2 font-mono text-xs pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                                  <span className="text-slate-500 dark:text-[#E5E5E5]/70">
                                    {rainRangeMode === 'custom' ? `Período (${customPeriodLabel})` : `Horizonte (${rainHorizonHours}h)`}
                                  </span>
                                  <strong className="text-[#FF8244] tabular-nums whitespace-nowrap shrink-0">{formatMm(selectedRain)}</strong>
                                </div>
                              )}

                              {/* Janelas Principais: 24h · 36h · 48h */}
                              <div className="grid grid-cols-3 divide-x divide-[#E5E5E5] dark:divide-[#233354] text-center font-mono text-xs">
                                <div className="px-1">
                                  <span className={`text-[10px] uppercase block ${isHorizonActive(24) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/65'}`}>
                                    24 Horas
                                  </span>
                                  <strong className={`tabular-nums mt-0.5 block ${isHorizonActive(24) ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'}`}>
                                    {formatMm(st.chuva_24h)}
                                  </strong>
                                </div>
                                <div className="px-1">
                                  <span className={`text-[10px] uppercase block ${isHorizonActive(36) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/65'}`}>
                                    36 Horas
                                  </span>
                                  <strong className={`tabular-nums mt-0.5 block ${isHorizonActive(36) ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'}`}>
                                    {formatMm(st.chuva_36h ?? st.chuva_24h)}
                                  </strong>
                                </div>
                                <div className="px-1">
                                  <span className={`text-[10px] uppercase block ${isHorizonActive(48) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/65'}`}>
                                    48 Horas
                                  </span>
                                  <strong className={`tabular-nums mt-0.5 block ${isHorizonActive(48) ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'}`}>
                                    {formatMm(st.chuva_48h)}
                                  </strong>
                                </div>
                              </div>

                              {/* Janelas Complementares: 1h · 4h · 12h · 96h */}
                              <div className="grid grid-cols-4 gap-1 pt-2.5 border-t border-[#E5E5E5] dark:border-[#233354] text-center font-mono text-[11px]">
                                <div>
                                  <span className={`text-[10px] block ${isHorizonActive(1) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/60'}`}>1h</span>
                                  <span className={`tabular-nums ${isHorizonActive(1) ? 'text-[#FF8244] font-semibold' : 'text-[#14213D] dark:text-white'}`}>{formatMm(st.chuva_1h)}</span>
                                </div>
                                <div>
                                  <span className={`text-[10px] block ${isHorizonActive(4) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/60'}`}>4h</span>
                                  <span className={`tabular-nums ${isHorizonActive(4) ? 'text-[#FF8244] font-semibold' : 'text-[#14213D] dark:text-white'}`}>{formatMm(st.chuva_4h)}</span>
                                </div>
                                <div>
                                  <span className={`text-[10px] block ${isHorizonActive(12) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/60'}`}>12h</span>
                                  <span className={`tabular-nums ${isHorizonActive(12) ? 'text-[#FF8244] font-semibold' : 'text-[#14213D] dark:text-white'}`}>{formatMm(st.chuva_12h)}</span>
                                </div>
                                <div>
                                  <span className={`text-[10px] block ${isHorizonActive(96) ? 'text-[#FF8244] font-semibold' : 'text-slate-500 dark:text-[#E5E5E5]/60'}`}>96h</span>
                                  <span className={`tabular-nums ${isHorizonActive(96) ? 'text-[#FF8244] font-semibold' : 'text-[#14213D] dark:text-white'}`}>{formatMm(st.chuva_96h)}</span>
                                </div>
                              </div>

                              {/* Chuva Hoje & Início da Chuva (linha limpa) */}
                              <div className="pt-2.5 border-t border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-2 text-[11px]">
                                {!isOnline ? (
                                  <span className="text-slate-500 dark:text-[#E5E5E5]/70">
                                    Início hoje: <strong>Sem leitura ativa</strong>
                                  </span>
                                ) : st.inicio_chuva_hoje || chHoje > 0 ? (
                                  <>
                                    <span className="text-slate-600 dark:text-[#E5E5E5]/80">
                                      Chuva hoje:{' '}
                                      <strong className="font-mono text-[#14213D] dark:text-white">
                                        {st.inicio_chuva_hoje ? `iniciou às ${st.inicio_chuva_hoje}` : 'registrada'}
                                      </strong>
                                    </span>
                                    <span className="font-mono font-semibold text-[#14213D] dark:text-[#FF8244] tabular-nums shrink-0">
                                      {formatMm(chHoje)}
                                      {chuvaTaxa > 0 ? ` (${chuvaTaxa.toFixed(1).replace('.', ',')} mm/h)` : ''}
                                    </span>
                                  </>
                                ) : (
                                  <>
                                    <span className="text-slate-500 dark:text-[#E5E5E5]/75">Chuva hoje: Sem registro desde 00h</span>
                                    <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/70 tabular-nums">0,0 mm</span>
                                  </>
                                )}
                              </div>

                              {/* Telemetria Única em Caixa Neutra (PWS / Offline / CEMADEN) */}
                              {hasRealTimePws ? (
                                <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                    <span className="uppercase font-semibold text-[#14213D] dark:text-white">
                                      Tempo Real Agora
                                    </span>
                                    <span>{shortClock ? `Leitura às ${shortClock}` : 'Ao vivo'}</span>
                                  </div>

                                  <div className="grid grid-cols-4 gap-1 text-center font-mono">
                                    <div>
                                      <span className="text-[9.5px] uppercase text-slate-500 dark:text-[#E5E5E5]/65 block">Temp.</span>
                                      <strong className="text-xs text-[#14213D] dark:text-white tabular-nums">
                                        {formatNum1(st.temp_atual, '°C')}
                                      </strong>
                                    </div>
                                    <div className="border-l border-[#E5E5E5] dark:border-[#233354] pl-1">
                                      <span className="text-[9.5px] uppercase text-slate-500 dark:text-[#E5E5E5]/65 block">Sensação</span>
                                      <strong className="text-xs text-[#FF8244] tabular-nums">
                                        {formatNum1(st.sensacao_atual ?? st.temp_atual, '°C')}
                                      </strong>
                                    </div>
                                    <div className="border-l border-[#E5E5E5] dark:border-[#233354] pl-1">
                                      <span className="text-[9.5px] uppercase text-slate-500 dark:text-[#E5E5E5]/65 block">Vento</span>
                                      <strong className="text-xs text-[#14213D] dark:text-white tabular-nums">
                                        {formatNum1(st.vento_atual ?? 0, ' km/h')}
                                      </strong>
                                      {st.vento_dir_cardinal && (
                                        <span className="text-[9px] text-slate-500 dark:text-[#E5E5E5]/60 block">
                                          Dir. {st.vento_dir_cardinal}
                                        </span>
                                      )}
                                    </div>
                                    <div className="border-l border-[#E5E5E5] dark:border-[#233354] pl-1">
                                      <span className="text-[9.5px] uppercase text-slate-500 dark:text-[#E5E5E5]/65 block">Rajadas</span>
                                      <strong className="text-xs text-[#14213D] dark:text-white tabular-nums">
                                        {formatNum1(st.rajada_atual ?? st.vento_atual ?? 0, ' km/h')}
                                      </strong>
                                    </div>
                                  </div>

                                  {((st.umidade_atual !== null && st.umidade_atual !== undefined) ||
                                    (st.pressao_atual !== null && st.pressao_atual !== undefined) ||
                                    (st.uv_atual !== null && st.uv_atual !== undefined)) && (
                                    <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap justify-between gap-2 text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                      {st.umidade_atual !== null && st.umidade_atual !== undefined && (
                                        <span>Umidade: {st.umidade_atual}%</span>
                                      )}
                                      {st.pressao_atual !== null && st.pressao_atual !== undefined && (
                                        <span>Pressão: {Number(st.pressao_atual).toFixed(1)} hPa</span>
                                      )}
                                      {st.uv_atual !== null && st.uv_atual !== undefined && (
                                        <span>UV: {st.uv_atual}</span>
                                      )}
                                    </div>
                                  )}

                                  <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                      <span className="uppercase font-semibold text-[#14213D] dark:text-white">
                                        Extremos Hoje
                                      </span>
                                      <span>
                                        24h: {formatNum1(st.vento_max_24h, '')} / {formatNum1(st.rajada_max_24h, ' km/h')}
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                                      <div>
                                        <span className="text-slate-500 dark:text-[#E5E5E5]/65">Maior Vento: </span>
                                        <strong className="text-[#14213D] dark:text-white tabular-nums">
                                          {formatNum1(ventoMaxHoje, ' km/h')}
                                        </strong>
                                        {st.hora_vento_max_hoje && (
                                          <span className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/60 block">
                                            às {st.hora_vento_max_hoje}
                                          </span>
                                        )}
                                      </div>
                                      <div className="border-l border-[#E5E5E5] dark:border-[#233354] pl-2">
                                        <span className="text-slate-500 dark:text-[#E5E5E5]/65">Maior Rajada: </span>
                                        <strong className="text-[#FF8244] tabular-nums">
                                          {formatNum1(rajadaMaxHoje, ' km/h')}
                                        </strong>
                                        {st.hora_rajada_max_hoje && (
                                          <span className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/60 block">
                                            às {st.hora_rajada_max_hoje}
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>
                                </div>
                              ) : !isOnline ? (
                                <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-center gap-2 text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                                  <WifiOff className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                                  <span>Estação temporariamente sem transmissão em tempo real no painel da rede.</span>
                                </div>
                              ) : (
                                <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                                  PCD Pluviométrica Oficial CEMADEN · Medição exclusiva de chuva (sem sensor local de vento/temperatura).
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {/* Rodapé discreto */}
                        <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-slate-500 dark:text-[#E5E5E5]/65 truncate">
                            {st.ultima_leitura || 'Hoje'}
                          </span>
                          {st.url && (
                            <a
                              href={st.url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[#14213D] dark:text-[#E5E5E5] hover:text-[#FF8244] transition-colors whitespace-nowrap shrink-0"
                            >
                              <span>{extLinkLabel}</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Sub-aba 3: Tabela Comparativa */}
            {showSub('tabela') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                    Tabela Comparativa da Rede Pluviométrica
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                    Comparativo ordenado {rainRangeMode === 'custom' ? `pelo período ${customPeriodLabel}` : `pelo acumulado de ${rainHorizonHours}h`} · Atualização: {acumulados?.atualizacao || '--'}
                  </p>
                </div>

                {/* Visualização da Tabela: Mobile Cards (md:hidden) vs Desktop Table (hidden md:block) */}
                <div>
                  {/* Seletor de Horizonte Rápido no Celular */}
                  <div className="md:hidden pb-3">
                    <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mb-1.5 font-medium">Acumulado em destaque:</div>
                    <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg text-center text-xs">
                      {[1, 4, 12, 24, 36, 48, 96].map((h) => (
                        <button
                          key={h}
                          onClick={() => selectRainHorizon(h)}
                          className={`py-1 rounded font-mono font-medium transition-colors cursor-pointer ${
                            isHorizonActive(h)
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-bold shadow-2xs'
                              : 'text-slate-600 dark:text-[#E5E5E5]/70'
                          }`}
                        >
                          {h}h
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={() => applyCustomPeriodPreset()}
                        className={`py-1 rounded font-mono font-medium transition-colors cursor-pointer ${
                          rainRangeMode === 'custom'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-bold shadow-2xs'
                            : 'text-slate-600 dark:text-[#E5E5E5]/70'
                        }`}
                      >
                        Período
                      </button>
                    </div>
                  </div>

                  {/* Cards no Celular (md:hidden) */}
                  <div className="md:hidden space-y-2.5">
                    {filteredStations.map((st) => {
                      const rainVal = getEffectiveStationRain(st);

                      return (
                        <div
                          key={st.codigo}
                          className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 shadow-2xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-sm text-[#14213D] dark:text-white leading-snug">
                                {st.nome_curto || st.nome}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                {st.codigo} · {st.rede} {st.bairro ? `· ${st.bairro}` : ''}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-[10px] text-slate-400 dark:text-[#E5E5E5]/50 block">{rainRangeMode === 'custom' ? customPeriodLabel : `${rainHorizonHours}h acumulado`}</span>
                              <span className={`text-base font-mono font-bold ${
                                rainVal && rainVal > 0 ? 'text-[#FF8244]' : 'text-slate-600 dark:text-[#E5E5E5]/80'
                              }`}>
                                {rainVal !== null && rainVal !== undefined ? `${rainVal.toFixed(1)} mm` : '--'}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center justify-between pt-1.5 border-t border-[#E5E5E5]/60 dark:border-[#233354]/60 text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                            <span>1h: {st.chuva_1h !== null ? `${st.chuva_1h.toFixed(1)}mm` : '--'}</span>
                            <span>24h: {st.chuva_24h !== null ? `${st.chuva_24h.toFixed(1)}mm` : '--'}</span>
                            <span>96h: {st.chuva_96h !== null ? `${st.chuva_96h.toFixed(1)}mm` : '--'}</span>
                            <span>Leitura: {st.ultima_leitura || '--'}</span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Tabela Ampla para Desktop (hidden md:block) */}
                  <div className="hidden md:block overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left border-collapse">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                          <th className="py-3 pr-5 font-medium min-w-[220px]">Estação / Localidade</th>
                          <th className="py-3 px-3 font-medium whitespace-nowrap">Rede</th>
                          {[1, 4, 12, 24, 36, 48, 96].map((h) => (
                            <th key={h} className="py-3 px-2.5 font-medium text-right whitespace-nowrap">
                              <button
                                onClick={() => selectRainHorizon(h)}
                                className={`cursor-pointer hover:text-[#14213D] dark:hover:text-white ${
                                  isHorizonActive(h) ? 'text-[#FF8244] font-semibold underline underline-offset-4' : ''
                                }`}
                              >
                                {h}h
                              </button>
                            </th>
                          ))}
                          {rainRangeMode === 'custom' && (
                            <th className="py-3 px-2.5 font-semibold text-right whitespace-nowrap text-[#FF8244]" title={customPeriodLabel}>
                              Período
                            </th>
                          )}
                          <th className="py-3 pl-4 font-medium whitespace-nowrap">Leitura</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] text-sm">
                        {filteredStations.map((st) => (
                          <tr key={st.codigo} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/70 transition-colors">
                            <td className="py-4 pr-5 min-w-[220px] align-top">
                              <div className="space-y-1">
                                <div className="font-medium text-[#14213D] dark:text-white leading-snug">
                                  {st.nome_curto || st.nome}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 leading-snug">
                                  {st.codigo}
                                  {st.bairro ? ` · ${st.bairro}` : ''}
                                </div>
                              </div>
                            </td>
                            <td className="py-4 px-3 text-xs text-slate-600 dark:text-[#E5E5E5]/80 whitespace-nowrap align-top">
                              {st.rede}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(1) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_1h !== null ? st.chuva_1h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(4) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_4h !== null ? st.chuva_4h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(12) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_12h !== null ? st.chuva_12h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(24) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_24h !== null ? st.chuva_24h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(36) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_36h !== null && st.chuva_36h !== undefined ? st.chuva_36h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(48) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_48h !== null ? st.chuva_48h.toFixed(1) : '--'}
                            </td>
                            <td className={`py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top ${isHorizonActive(96) ? 'font-semibold text-[#FF8244]' : ''}`}>
                              {st.chuva_96h !== null ? st.chuva_96h.toFixed(1) : '--'}
                            </td>
                            {rainRangeMode === 'custom' && (() => {
                              const customVal = getEffectiveStationRain(st);
                              return (
                                <td className="py-4 px-2.5 text-right font-mono text-xs tabular-nums whitespace-nowrap align-top font-semibold text-[#FF8244]">
                                  {customVal !== null ? customVal.toFixed(1) : '--'}
                                </td>
                              );
                            })()}
                            <td className="py-4 pl-4 text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/70 whitespace-nowrap align-top">
                              {st.ultima_leitura || '--'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            )}

            {/* Sub-aba 4: Histórico Completo das Estações em Planilha */}
            {showSub('planilha') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg sm:text-xl font-semibold text-[#14213D] dark:text-white">
                      Histórico Completo das Estações em Planilha
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                      Registros horários, diários e mensais com vento, temperatura e sistemas atuantes
                      {historico ? ` · ${historico.total_dias} dias · ${historico.total_horas}h registradas` : ''}
                    </p>
                  </div>

                  <div className="w-full sm:w-auto grid grid-cols-3 sm:flex sm:items-center gap-1.5 shrink-0 pt-2 sm:pt-0">
                    {historico?.arquivos_planilha && (
                      <>
                        <a
                          href={`${SITE_BASE}/${historico.arquivos_planilha.xlsx}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1 py-2 sm:py-1.5 px-1 sm:px-3 text-[11px] sm:text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors text-center whitespace-nowrap shadow-2xs"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                          <span>Excel</span>
                        </a>
                        <a
                          href={`${SITE_BASE}/${historico.arquivos_planilha.csv}`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center justify-center gap-1 py-2 sm:py-1.5 px-1 sm:px-3 text-[11px] sm:text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors text-center whitespace-nowrap shadow-2xs"
                        >
                          <Download className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                          <span>CSV Geral</span>
                        </a>
                      </>
                    )}
                    <button
                      onClick={handleDownloadFilteredHistCsv}
                      className="inline-flex items-center justify-center gap-1 py-2 sm:py-1.5 px-1 sm:px-3 text-[11px] sm:text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] transition-colors cursor-pointer text-center whitespace-nowrap shadow-2xs"
                    >
                      <Download className="w-3.5 h-3.5 text-[#FF8244] shrink-0" />
                      <span>CSV Filtro</span>
                    </button>
                  </div>
                </div>

                {/* Controles de Modo e Filtros da Planilha */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="w-full sm:w-auto grid grid-cols-3 sm:flex sm:items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                      {[
                        { id: 'horario', label: 'Horário', full: 'Horário Completo' },
                        { id: 'diario', label: 'Diário', full: 'Totais Diários' },
                        { id: 'mensal', label: 'Mensal', full: 'Totais Mensais' },
                      ].map((m) => (
                        <button
                          key={m.id}
                          onClick={() => setHistoryMode(m.id as 'horario' | 'diario' | 'mensal')}
                          className={`py-1.5 px-1 sm:px-3.5 text-[11px] sm:text-xs rounded-md transition-all cursor-pointer text-center whitespace-nowrap ${
                            historyMode === m.id
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-bold shadow-xs'
                              : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white font-medium'
                          }`}
                        >
                          <span className="sm:hidden">{m.label}</span>
                          <span className="hidden sm:inline">{m.full}</span>
                        </button>
                      ))}
                    </div>

                    <div className="text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                      {historyMode === 'mensal'
                        ? `${historico?.resumo_mensal?.length ?? 0} meses consolidados`
                        : historyMode === 'diario'
                          ? `${filteredHistDaily.slice(0, 45).length} dias exibidos`
                          : `${filteredHistHourly.length} registros horários`}
                    </div>
                  </div>

                  {historyMode !== 'mensal' && (
                    <div className="space-y-2 pt-3 border-t border-[#E5E5E5] dark:border-[#233354] text-xs">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <select
                          value={histMonthFilter}
                          onChange={(e) => setHistMonthFilter(e.target.value)}
                          aria-label="Filtrar por mês"
                          className="w-full px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white cursor-pointer"
                        >
                          <option value="all">Todos os Meses</option>
                          {histMonthOptions.map((m) => (
                            <option key={m.ano_mes} value={m.ano_mes}>
                              {m.rotulo}
                            </option>
                          ))}
                        </select>

                        <input
                          type="text"
                          value={histDateFilter}
                          onChange={(e) => setHistDateFilter(e.target.value)}
                          placeholder="Buscar data (ex: 26/10)..."
                          className="w-full px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#FF8244]"
                        />
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] cursor-pointer text-xs whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={histRainOnly}
                            onChange={(e) => setHistRainOnly(e.target.checked)}
                            className="accent-[#FF8244]"
                          />
                          <span>Com chuva (&gt; 0 mm)</span>
                        </label>

                        <button
                          onClick={() => setHistSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
                          className="px-3 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] font-mono text-xs cursor-pointer hover:border-[#FF8244] transition-colors whitespace-nowrap"
                        >
                          {histSortOrder === 'desc' ? 'Mais Recentes ↓' : 'Cronológica ↑'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto">
                  {historyMode === 'mensal' ? (
                    <div className="space-y-6">
                      <table className="w-full min-w-[820px] text-left border-collapse text-xs sm:text-sm">
                        <thead>
                          <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                            <th className="py-3 pr-4 font-medium min-w-[140px]">Mês</th>
                            <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Dias (Chuva / Reg.)</th>
                            <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Média Municipal</th>
                            <th className="py-3 px-3 font-medium text-right min-w-[160px]">Maior Estação</th>
                            <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Rajada Máx.</th>
                            <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Temp (Mín–Máx)</th>
                            <th className="py-3 pl-4 font-medium min-w-[160px]">Dia Mais Chuvoso</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                          {(historico?.resumo_mensal ?? []).map((m) => (
                            <tr key={m.ano_mes} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60">
                              <td className="py-4 pr-4 font-semibold text-[#14213D] dark:text-white align-top whitespace-nowrap">
                                {m.rotulo_mes}
                              </td>
                              <td className="py-4 px-3 text-right font-mono align-top whitespace-nowrap">
                                {m.dias_com_chuva} / {m.dias_registrados}
                              </td>
                              <td className="py-4 px-3 text-right font-mono text-[#14213D] dark:text-white font-semibold align-top whitespace-nowrap">
                                {m.chuva_total_media_mm.toFixed(1)} mm
                              </td>
                              <td className="py-4 px-3 text-right font-mono align-top">
                                <div className="space-y-1">
                                  <div className="font-semibold text-[#FF8244] whitespace-nowrap">
                                    {m.chuva_maior_estacao_mm.toFixed(1)} mm
                                  </div>
                                  <div className="text-[11px] font-sans font-normal text-slate-500 dark:text-[#E5E5E5]/70 leading-snug">
                                    {m.chuva_maior_estacao_nome}
                                  </div>
                                </div>
                              </td>
                              <td className="py-4 px-3 text-right font-mono text-xs align-top whitespace-nowrap">
                                {m.vento_rajada_max_kmh ? `${m.vento_rajada_max_kmh.toFixed(1)} km/h` : '--'}
                              </td>
                              <td className="py-4 px-3 text-right font-mono text-xs align-top whitespace-nowrap">
                                {m.temp_min_c !== undefined && m.temp_max_c !== undefined
                                  ? `${m.temp_min_c.toFixed(1)}° – ${m.temp_max_c.toFixed(1)}°C`
                                  : '--'}
                              </td>
                              <td className="py-4 pl-4 text-xs text-slate-600 dark:text-[#E5E5E5]/80 align-top leading-snug">
                                {m.dia_mais_chuvoso || '--'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {(historico?.resumo_mensal ?? []).map((m) => (
                          <div
                            key={`${m.ano_mes}-meta`}
                            className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs"
                          >
                            <div className="font-semibold text-[#14213D] dark:text-white">{m.rotulo_mes} — Sistemas & Características</div>
                            {m.sistema_atuante_mes && (
                              <p className="text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{m.sistema_atuante_mes}</p>
                            )}
                            {m.caracteristicas_mes && (
                              <p className="text-slate-500 dark:text-[#E5E5E5]/75 leading-relaxed">{m.caracteristicas_mes}</p>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : historyMode === 'diario' ? (
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-slate-500 dark:text-[#E5E5E5]/70">
                          <th className="py-3 pr-4 font-medium min-w-[115px]">Data</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Média</th>
                          <th className="py-3 px-3 font-medium text-right min-w-[165px]">Pico Rede</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Vento / Rajada Máx</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Temp (Mín/Máx)</th>
                          <th className="py-3 pl-4 font-medium min-w-[220px]">Sistema Sinótico Atuante</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                        {filteredHistDaily.slice(0, 45).map((d) => (
                          <tr
                            key={d.data_br}
                            onClick={() => {
                              if (d.data_iso) {
                                setSelectedCalendarIso(d.data_iso);
                                setSubForTab('chuva', 'calendario');
                              }
                            }}
                            title="Clique para abrir este dia no Calendário Diário"
                            className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 cursor-pointer"
                          >
                            <td className="py-3.5 pr-4 font-mono whitespace-nowrap align-top">
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#14213D] dark:text-white">{d.data_br}</div>
                                <div className="text-[10px] text-slate-500">{d.horas_com_chuva}h c/ chuva</div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-[#14213D] dark:text-white whitespace-nowrap align-top">
                              {d.chuva_total_media_mm.toFixed(1)} mm
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono align-top">
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#FF8244] whitespace-nowrap">
                                  {d.chuva_maior_estacao_mm.toFixed(1)} mm
                                </div>
                                <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65 leading-snug">
                                  {d.chuva_maior_estacao_nome}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono whitespace-nowrap align-top">
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#14213D] dark:text-white">
                                  {d.vento_rajada_max_kmh ? `${d.vento_rajada_max_kmh.toFixed(1)} km/h` : '--'}
                                </div>
                                <div className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                                  {d.vento_vel_max_kmh ? `Máx sust.: ${d.vento_vel_max_kmh.toFixed(1)} km/h · ` : ''}
                                  {d.vento_dir_predominante || '--'}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono whitespace-nowrap align-top">
                              {d.temp_min_c !== undefined && d.temp_max_c !== undefined
                                ? `${d.temp_min_c.toFixed(1)}° / ${d.temp_max_c.toFixed(1)}°`
                                : '--'}
                            </td>
                            <td className="py-3.5 pl-4 text-slate-600 dark:text-[#E5E5E5]/80 align-top leading-relaxed">
                              <div className="font-medium text-[#14213D] dark:text-white">
                                {d.categoria_sistema || d.sistema_atuante_dia || '--'}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full min-w-[880px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-slate-500 dark:text-[#E5E5E5]/70">
                          <th className="py-3 pr-4 font-medium whitespace-nowrap min-w-[130px]">Data / Hora</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Chuva (mm/h)</th>
                          <th className="py-3 px-3 font-medium text-right min-w-[165px]">Pico Estação</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Vento / Rajada</th>
                          <th className="py-3 px-3 font-medium text-right whitespace-nowrap">Temp / Umid / Press</th>
                          <th className="py-3 pl-4 font-medium min-w-[220px]">Sistema do Dia</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                        {filteredHistHourly.map((h) => (
                          <tr key={`${h.data_iso}-${h.horario}`} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60">
                            <td className="py-3.5 pr-4 font-mono whitespace-nowrap text-[#14213D] dark:text-white align-top">
                              {h.data_br} · <strong className="text-[#FF8244]">{h.horario}</strong>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono text-[#14213D] dark:text-white whitespace-nowrap align-top">
                              {h.chuva_mm_hora.toFixed(1)} mm
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono align-top">
                              <div className="space-y-0.5">
                                <div className="font-semibold text-[#FF8244] whitespace-nowrap">
                                  {h.chuva_max_estacao_mm.toFixed(1)} mm
                                </div>
                                <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65 leading-snug">
                                  {h.chuva_max_estacao_nome}
                                </div>
                              </div>
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono whitespace-nowrap align-top">
                              {h.vento_direcao_cardeal || '--'} {h.vento_velocidade_kmh?.toFixed(0) ?? '--'}/{h.vento_rajada_kmh?.toFixed(0) ?? '--'} km/h
                            </td>
                            <td className="py-3.5 px-3 text-right font-mono whitespace-nowrap align-top">
                              {h.temperatura_c?.toFixed(1) ?? '--'}°C · {h.umidade_pct ?? '--'}% · {h.pressao_hpa?.toFixed(0) ?? '--'} hPa
                            </td>
                            <td className="py-3.5 pl-4 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 align-top leading-relaxed">
                              {h.sistema_atuante_dia || '--'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ================= ABA 3: NÍVEL DO RIO ================= */}
        {activeTab === 'rio' && (
          <div className="space-y-8">
            {showSub('cota') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                      {rj?.codigo || 'INEA 2241036'} · {rj?.rede || 'INEA Alerta de Cheias'}
                    </div>
                    <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white mt-1">
                      Cota Atual & Calha do Rio — {rj?.nome_curto || 'Rio Jundiá (Cantagalo)'}
                    </h1>
                    <p className={`text-xs mt-1 font-medium ${rioFreshness.isStaleOver24h ? 'text-amber-700 dark:text-amber-300' : 'text-slate-500 dark:text-[#E5E5E5]/70'}`}>
                      {rioFreshness.text} · Tendência: {rj?.tendencia_rio || 'Atualizando...'}
                    </p>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      o Rio Jundiá está com {rj?.nivel_rio || 'nível em verificação'} ({rj ? `${rj.alerta_maximo_pct.toFixed(0)}% da calha` : 'carregando'}). O transbordo ocorre apenas a partir de {rj?.cota_transbordo || '2,84 m'}.
                    </p>
                  </div>

                  {rj?.url && (
                    <a
                      href={rj.url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                    >
                      Portal INEA Alerta de Cheias <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                    </a>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-[#E5E5E5]/65">Cota Atual</div>
                    <div className="font-mono text-2xl sm:text-3xl font-bold text-[#14213D] dark:text-white mt-1.5 tabular-nums">
                      {rj?.nivel_rio || '--'}
                    </div>
                    {rj?.status_rio && (
                      <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75 mt-1">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                        <span>{rj.status_rio}</span>
                      </div>
                    )}
                  </div>
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-[#E5E5E5]/65">Ocupação Calha</div>
                    <div className="font-mono text-2xl sm:text-3xl font-bold text-[#FF8244] mt-1.5 tabular-nums">
                      {rj ? `${rj.alerta_maximo_pct.toFixed(1)}%` : '--'}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                      Cota Normal
                    </div>
                    <div className="font-mono text-lg sm:text-xl font-semibold text-slate-700 dark:text-slate-200 mt-1.5 tabular-nums">
                      {rj?.cota_normal || '1.50 m'}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                      Cota de Atenção
                    </div>
                    <div className="font-mono text-lg sm:text-xl font-semibold text-slate-700 dark:text-slate-200 mt-1.5 tabular-nums">
                      {rj?.cota_atencao || '1.99 m'}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                      Cota de Alerta
                    </div>
                    <div className="font-mono text-lg sm:text-xl font-semibold text-slate-700 dark:text-slate-200 mt-1.5 tabular-nums">
                      {rj?.cota_alerta || '2.27 m'}
                    </div>
                  </div>
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                    <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                      Cota Transbordo
                    </div>
                    <div className="font-mono text-lg sm:text-xl font-semibold text-slate-700 dark:text-slate-200 mt-1.5 tabular-nums">
                      {rj?.cota_transbordo || '2.84 m'}
                    </div>
                  </div>
                </div>
              </section>
            )}

            {showSub('historico') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                      Histórico Telemétrico 24h & Leituras INEA
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                      {displayedRiverReadings.length} leituras exibidas · Fonte: Sistema de Alerta de Cheias INEA-RJ
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {riverDates.length > 0 && (
                      <select
                        value={riverDateFilter}
                        onChange={(e) => setRiverDateFilter(e.target.value)}
                        aria-label="Filtrar dia da leitura do rio"
                        className="px-3 py-1.5 text-xs font-mono rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white cursor-pointer"
                      >
                        <option value="all">Últimas 24h (Tempo Real)</option>
                        {riverDates.map((d) => (
                          <option key={d} value={d}>
                            {formatDateBr(d)}
                          </option>
                        ))}
                      </select>
                    )}
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                      <button
                        onClick={() => setRiverInterval('hourly')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                          riverInterval === 'hourly'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                        }`}
                      >
                        Hora a hora
                      </button>
                      <button
                        onClick={() => setRiverInterval('all')}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                          riverInterval === 'all'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                        }`}
                      >
                        Todas (15 min)
                      </button>
                    </div>
                    <button
                      onClick={handleDownloadRiverCsv}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-white cursor-pointer transition-colors"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244]" />
                      CSV
                    </button>
                  </div>
                </div>

                {/* 4 KPIs do período selecionado */}
                {riverDayStats && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65">Cota Mínima do Período</div>
                      <div className="text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                        {riverDayStats.min.toFixed(2)} m
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65">Cota Máxima do Período</div>
                      <div className="text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                        {riverDayStats.max.toFixed(2)} m
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65">Variação da Lâmina</div>
                      <div className="text-xl sm:text-2xl font-bold text-[#FF8244] mt-1 tabular-nums">
                        {riverDayStats.variation.toFixed(2)} m
                      </div>
                    </div>
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-sans text-slate-500 dark:text-[#E5E5E5]/65">Chuva Acum. 24h (Leitura)</div>
                      <div className="text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                        {riverDayStats.rain24h.toFixed(1)} mm
                      </div>
                    </div>
                  </div>
                )}

                <RiverChart
                  readings={displayedRiverReadings}
                  cotaNormalNum={parseFloat(rj?.cota_normal || '1.50') || 1.5}
                  cotaAtencaoNum={parseFloat(rj?.cota_atencao || '1.99') || 1.99}
                  cotaAlertaNum={parseFloat(rj?.cota_alerta || '2.27') || 2.27}
                  cotaTransbordoNum={parseFloat(rj?.cota_transbordo || '2.84') || 2.84}
                />

                <div className="overflow-x-auto pt-4 border-t border-[#E5E5E5] dark:border-[#233354]">
                  <table className="w-full min-w-[720px] text-left border-collapse text-xs sm:text-sm">
                    <thead>
                      <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                        <th className="py-2.5 pr-4 font-medium">Data / Horário (BRT)</th>
                        <th className="py-2.5 px-3 font-medium text-right">Cota (m)</th>
                        <th className="py-2.5 px-3 font-medium">Estágio</th>
                        <th className="py-2.5 px-3 font-medium text-right">Folga Transbordo</th>
                        <th className="py-2.5 px-3 font-medium text-right">Chuva 1h</th>
                        <th className="py-2.5 px-3 font-medium text-right">Chuva 24h</th>
                        <th className="py-2.5 pl-4 font-medium text-right">Chuva 30d</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                      {displayedRiverReadings.slice().reverse().slice(0, 60).map((r) => {
                        const transbordo = parseFloat(rj?.cota_transbordo || '2.84') || 2.84;
                        const folga = Math.max(0, transbordo - r.nivel);
                        const estagio =
                          r.nivel >= transbordo
                            ? 'Transbordo'
                            : r.nivel >= 2.27
                              ? 'Alerta'
                              : r.nivel >= 1.99
                                ? 'Atenção'
                                : r.nivel >= 1.5
                                  ? 'Vigilância'
                                  : 'Normal';
                        const estagioDot =
                          r.nivel >= transbordo
                            ? 'bg-rose-500'
                            : r.nivel >= 2.27
                              ? 'bg-[#FF8244]'
                              : r.nivel >= 1.99
                                ? 'bg-[#FF8244]'
                                : r.nivel >= 1.5
                                  ? 'bg-[#3A73BA]'
                                  : 'bg-emerald-500';
                        return (
                          <tr key={r.datetime_brt} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition-colors">
                            <td className="py-3 pr-4 align-top font-mono text-xs text-slate-600 dark:text-[#E5E5E5]/80 whitespace-nowrap">
                              {r.datetime_brt.replace('T', ' ').slice(0, 16)}
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono font-semibold text-[#14213D] dark:text-white tabular-nums whitespace-nowrap">
                              {r.nivel.toFixed(2)} m
                            </td>
                            <td className="py-3 px-3 align-top text-xs font-medium text-[#14213D] dark:text-[#E5E5E5] whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <span className={`w-1.5 h-1.5 rounded-full ${estagioDot}`} aria-hidden="true" />
                                {estagio}
                              </span>
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono text-xs text-slate-600 dark:text-[#E5E5E5]/80 tabular-nums whitespace-nowrap">
                              +{folga.toFixed(2)} m
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono text-slate-600 dark:text-[#E5E5E5]/80 tabular-nums whitespace-nowrap">
                              {r.chuva_1h.toFixed(1)} mm
                            </td>
                            <td className="py-3 px-3 align-top text-right font-mono text-slate-600 dark:text-[#E5E5E5]/80 tabular-nums whitespace-nowrap">
                              {r.chuva_24h.toFixed(1)} mm
                            </td>
                            <td className="py-3 pl-4 align-top text-right font-mono tabular-nums text-slate-500 dark:text-[#E5E5E5]/65 whitespace-nowrap">
                              {r.chuva_30d.toFixed(1)} mm
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                  <span className="font-semibold text-[#14213D] dark:text-white">Escala de Cotas:</span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                    &lt; 1,50 m Normal
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#3A73BA]" aria-hidden="true" />
                    1,50–1,98 m Vigilância
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                    ≥ 1,99 m Atenção
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                    ≥ 2,27 m Alerta
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                    ≥ 2,84 m Transbordo
                  </span>
                </div>
              </section>
            )}

            {showSub('macae') && (
              <section className="space-y-6">
                {/* Cabeçalho e Cotas da Bacia */}
                {(() => {
                  const basinStations = normalizeBasinStations(ineaCheias, ineaMacaeOstras, rj);
                  const byKey = new Map(basinStations.map((s) => [s.key, s]));
                  const stBaiao = byKey.get('ponte_do_baiao');
                  const stSaoRomao = byKey.get('sao_romao');
                  const stGaldinopolis = byKey.get('galdinopolis');
                  const stMacaeCima = byKey.get('macae_de_cima');
                  const stJundia = byKey.get('jundia');
                  const stSana = byKey.get('barra_do_sana');
                  const stImboassica = byKey.get('lagoa_de_imboassica');
                  const stSaoPedro = byKey.get('sao_pedro');
                  const stPiller = byKey.get('piller');
                  const stGlicerio = byKey.get('glicerio');
                  const tideNow = computeCurrentTideEstimate(tabuaMares);
                  const activeBasin = basinStations.filter((s) => s.nivelNum !== null);
                  const sortedByPct = [...activeBasin].sort((a, b) => (b.pctCalha ?? 0) - (a.pctCalha ?? 0));
                  const latestBasinRead = ineaMacaeOstras?.atualizacao || activeBasin[0]?.leitura || '--';

                  type RiverSummaryCard = {
                    nome: string;
                    subtipo: string;
                    icon: string;
                    cotaDisplay: string;
                    cotaUnitNote: string;
                    statusLabel: string;
                    tone: ReturnType<typeof getCotaToneClasses>;
                    pctCalha: number | null;
                    thresholdsLine: string;
                    leituraLine: string;
                    descricao: string;
                    footerLabel: string;
                    url: string;
                    miniGauges?: Array<{ label: string; cota: string }>;
                  };

                  const mkStationCard = (
                    nome: string,
                    subtipo: string,
                    icon: string,
                    st: typeof stBaiao,
                    fallbackUrl: string,
                    fallbackFooter: string,
                    descricao: string,
                    miniGauges?: Array<{ label: string; cota: string }>
                  ): RiverSummaryCard => {
                    const hasVal = Boolean(st && st.nivelNum !== null);
                    const tone = getCotaToneClasses(st?.status || 'VIGILÂNCIA', hasVal);
                    return {
                      nome,
                      subtipo,
                      icon,
                      cotaDisplay: st ? st.cotaTxt : '--',
                      cotaUnitNote: st?.nome
                        ? `${st.nome}${st.pctCalha !== null ? ` · ${st.pctCalha}% da calha` : ''}`
                        : 'Sem leitura',
                      statusLabel: st?.status || 'SEM DADO',
                      tone,
                      pctCalha: st?.pctCalha ?? null,
                      thresholdsLine: st
                        ? `Atenção ${st.atencaoTxt} · Alerta ${st.alertaTxt} · Transb. ${st.transbordoTxt}`
                        : 'Aguardando leitura INEA',
                      leituraLine: st
                        ? `Tendência: ${st.tendencia} · ${st.leitura}${st.chuva24h !== null ? ` · Chuva 24h: ${st.chuva24h.toFixed(1)} mm` : ''}`
                        : '--',
                      descricao,
                      footerLabel: st ? `INEA ${st.codigo || st.nome}` : fallbackFooter,
                      url: st?.link || fallbackUrl,
                      miniGauges,
                    };
                  };

                  const riverCards: RiverSummaryCard[] = [
                    mkStationCard(
                      'Rio Macaé',
                      'Rio Principal — Ponte do Baião & Cabeceiras',
                      '🌊',
                      stBaiao,
                      'https://alertadecheias.inea.rj.gov.br/alertadecheias/BE71501220.html',
                      'INEA BE715012',
                      'Nasce em Macaé de Cima (Nova Friburgo), percorre ~170 km até a foz em Macaé. Cota destacada na régua Ponte do Baião.',
                      [
                        { label: 'São Romão', cota: stSaoRomao?.cotaTxt || '--' },
                        { label: 'Galdinópolis', cota: stGaldinopolis?.cotaTxt || '--' },
                        { label: 'Macaé de Cima', cota: stMacaeCima?.cotaTxt || '--' },
                      ]
                    ),
                    mkStationCard(
                      'Rio Jundiá',
                      'Rio das Ostras — INEA 2241036',
                      '📡',
                      stJundia,
                      rj?.url || 'https://alertadecheias.inea.rj.gov.br/alertadecheias/224103620.html',
                      'INEA 2241036',
                      'Principal curso d’água de Rio das Ostras (Cantagalo, Âncora, Cláudio Ribeiro), com leitura automática a cada 15 min.',
                      stJundia?.folgaTransbordoTxt
                        ? [
                            { label: 'Folga', cota: stJundia.folgaTransbordoTxt.replace('Folga ', '') },
                            { label: 'Atenção', cota: stJundia.atencaoTxt },
                            { label: 'Transbordo', cota: stJundia.transbordoTxt },
                          ]
                        : undefined
                    ),
                    mkStationCard(
                      'Rio Sana',
                      'Barra do Sana — Macaé · INEA BE708480',
                      '⛰️',
                      stSana,
                      'https://alertadecheias.inea.rj.gov.br/alertadecheias/BE70848020.html',
                      'INEA BE708480',
                      'Afluente serrano relevante para antecipar ondas de cheia 12–24h à frente no médio e baixo Rio Macaé.'
                    ),
                    mkStationCard(
                      'Lagoa de Imboassica',
                      'Divisa Macaé / Rio das Ostras · INEA BE711318',
                      '💧',
                      stImboassica,
                      'https://alertadecheias.inea.rj.gov.br/alertadecheias/BE71131820.html',
                      'INEA BE711318',
                      'Sistema lagunar costeiro na divisa sul com Macaé; reflete diretamente chuvas na microbacia e extravasamentos costeiros.'
                    ),
                    mkStationCard(
                      'Rio São Pedro',
                      'Macaé — INEA 2241031 · Afluente Macaé',
                      '🏞️',
                      stSaoPedro,
                      'https://alertadecheias.inea.rj.gov.br/alertadecheias/224103120.html',
                      'INEA 2241031',
                      stGlicerio && stGlicerio.nivelNum === null
                        ? `Monitora a sub-bacia de São Pedro/Frade. Estação vizinha Glicério está sem leitura desde ${stGlicerio.leitura}.`
                        : 'Monitora a sub-bacia rural de São Pedro e o aporte serrano norte para a parte baixa do Rio Macaé.'
                    ),
                    mkStationCard(
                      'Rio Bonito (Piller)',
                      'Nova Friburgo — INEA BE707404',
                      '⛰️',
                      stPiller,
                      'https://alertadecheias.inea.rj.gov.br/alertadecheias/BE70740420.html',
                      'INEA BE707404',
                      'Cabeceira em Nova Friburgo com resposta rápida a chuvas orográficas intensas na Serra do Mar.'
                    ),
                    {
                      nome: 'Canal das Ostras',
                      subtipo: 'Ligação Lagos-Mar · Sem régua fluvial própria',
                      icon: '🌐',
                      cotaDisplay: tideNow ? `${tideNow.currentHeightM.toFixed(2)} m` : '--',
                      cotaUnitNote: tideNow
                        ? `Maré astronômica est. (${tideNow.phase})`
                        : 'Tábua de Marés CHM Imbetiba',
                      statusLabel: tideNow ? 'MARÉ CHM' : 'COSTEIRO',
                      tone: getCotaToneClasses('VIGILÂNCIA', Boolean(tideNow)),
                      pctCalha: tideNow ? Math.min(100, Math.max(0, Math.round((tideNow.currentHeightM / 1.5) * 100))) : null,
                      thresholdsLine: tideNow
                        ? `Próxima ${tideNow.nextEvent.tipo === 'PREAMAR' ? 'preia-mar' : 'baixa-mar'}: ${tideNow.nextEvent.altura.toFixed(2)} m às ${tideNow.nextEvent.hora}`
                        : 'Canal controlado pelo regime de marés oceânicas',
                      leituraLine: stImboassica
                        ? `Referência lagunar vizinha (Imboassica): ${stImboassica.cotaTxt}`
                        : 'Estação sem régua fluviométrica telemétrica no Canal',
                      descricao:
                        'Sem estação fluviométrica dedicada no Canal das Ostras; o nível costeiro acompanha a maré astronômica (CHM/Marinha) e a Lagoa de Imboassica.',
                      footerLabel: 'CHM Imbetiba · Costeiro',
                      url: 'https://www.marinha.mil.br/chm/tabuas-de-mare',
                    },
                    {
                      nome: 'Rio Macabu',
                      subtipo: 'Bacia RH-VIII Norte · Carapebus / Conceição',
                      icon: '🏞️',
                      cotaDisplay: 'Sem API',
                      cotaUnitNote: 'ANA 58870000 (token restrito)',
                      statusLabel: 'EXTERNA ANA',
                      tone: getCotaToneClasses('OFFLINE', false),
                      pctCalha: null,
                      thresholdsLine: 'INEA RH-VIII online não inclui régua no Rio Macabu',
                      leituraLine: 'Consulta manual disponível no portal HidroWeb / SNIRH',
                      descricao:
                        'Afluente norte na região de Carapebus e Conceição de Macabu. O endpoint público aberto da ANA retorna 0 registros para a estação 58870000.',
                      footerLabel: 'ANA 58870000 · HidroWeb',
                      url: 'https://www.snirh.gov.br/hidroweb/mapa',
                    },
                    {
                      nome: 'Sala de Situação INEA RH-VIII',
                      subtipo: 'Painel Integrado da Bacia',
                      icon: '🏢',
                      cotaDisplay: `${activeBasin.length}/${basinStations.length || 10}`,
                      cotaUnitNote: 'estações telemétricas ativas',
                      statusLabel: sortedByPct[0]?.status || 'MONITORADO',
                      tone: getCotaToneClasses(sortedByPct[0]?.status || 'VIGILÂNCIA', activeBasin.length > 0),
                      pctCalha: sortedByPct[0]?.pctCalha ?? null,
                      thresholdsLine: sortedByPct[0]
                        ? `Maior ocupação: ${sortedByPct[0].nome} (${sortedByPct[0].cotaTxt} · ${sortedByPct[0].pctCalha ?? '--'}%)`
                        : 'Consolidando rede INEA',
                      leituraLine: `Atualização INEA RH-VIII: ${latestBasinRead}`,
                      descricao:
                        'Monitoramento contínuo da rede Alerta de Cheias INEA em Macaé, Rio das Ostras e Nova Friburgo.',
                      footerLabel: 'sala.situacao@inea.rj.gov.br',
                      url: 'https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php',
                      miniGauges: sortedByPct.slice(0, 3).map((s) => ({
                        label: s.nome.replace(/^Lagoa de /i, '').replace(/^Ponte do /i, ''),
                        cota: s.cotaTxt,
                      })),
                    },
                  ];

                  return (
                    <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 space-y-5">
                      <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div>
                          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                            Bacia Hidrográfica RH-VIII · INEA · ANA · CHM
                          </div>
                          <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white mt-1">
                            Rios de Macaé e Região — Cotas e Níveis em Tempo Real
                          </h2>
                          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                            Cotas fluviométricas oficiais em metros (m), ocupação da calha até o transbordo e tendência nas estações da bacia RH-VIII
                          </p>
                        </div>
                        <div className="shrink-0 px-3 py-2 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-right">
                          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                            Rede INEA RH-VIII
                          </div>
                          <div className="text-xs font-mono font-semibold text-[#14213D] dark:text-white">
                            {activeBasin.length}/{basinStations.length || 10} ativas · {latestBasinRead}
                          </div>
                        </div>
                      </div>

                      {/* Grade 3x3 com cota principal destacada em cada card */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                        {riverCards.map((rio) => (
                          <div
                            key={rio.nome}
                            className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between gap-3"
                          >
                            <div className="space-y-3">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5">
                                    <span className="text-base shrink-0">{rio.icon}</span>
                                    <span className="font-semibold text-sm text-[#14213D] dark:text-white">
                                      {rio.nome}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65 font-mono mt-0.5">
                                    {rio.subtipo}
                                  </div>
                                </div>
                                <span
                                  className={`shrink-0 px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase border ${rio.tone.badgeCls}`}
                                >
                                  {rio.statusLabel}
                                </span>
                              </div>

                              {/* Bloco focal de Cota (m) */}
                              <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span
                                    className={`font-display text-2xl font-bold tabular-nums tracking-tight whitespace-nowrap shrink-0 ${rio.tone.valueCls}`}
                                  >
                                    {rio.cotaDisplay}
                                  </span>
                                  <span className="text-[10.5px] leading-tight font-mono text-slate-600 dark:text-[#E5E5E5]/80 text-right">
                                    {rio.cotaUnitNote}
                                  </span>
                                </div>
                                {rio.pctCalha !== null && (
                                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-[#0B1324] overflow-hidden">
                                    <div
                                      className={`h-full rounded-full transition-all duration-300 ${rio.tone.barCls}`}
                                      style={{ width: `${Math.min(100, Math.max(4, rio.pctCalha))}%` }}
                                    />
                                  </div>
                                )}
                                <div className="text-[10px] font-mono text-slate-600 dark:text-[#E5E5E5]/75 leading-snug">
                                  {rio.thresholdsLine}
                                </div>
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                                  {rio.leituraLine}
                                </div>
                              </div>

                              {rio.miniGauges && rio.miniGauges.length > 0 && (
                                <div className="grid grid-cols-3 gap-1.5">
                                  {rio.miniGauges.map((mg) => (
                                    <div
                                      key={mg.label}
                                      className="px-2 py-1.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]"
                                    >
                                      <div className="text-[9px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 truncate">
                                        {mg.label}
                                      </div>
                                      <div className="text-xs font-mono font-bold text-[#14213D] dark:text-white tabular-nums mt-0.5">
                                        {mg.cota}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}

                              <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                                {rio.descricao}
                              </p>
                            </div>

                            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                              <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                {rio.footerLabel}
                              </span>
                              <a
                                href={rio.url}
                                target="_blank"
                                rel="noreferrer"
                                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors bg-white dark:bg-[#14213D]"
                              >
                                Ver <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                              </a>
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Tabela completa de todas as estações da Bacia RH-VIII INEA */}
                      {basinStations.length > 0 && (
                        <div className="pt-4 border-t border-[#E5E5E5] dark:border-[#233354] space-y-3">
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                            <div>
                              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                                Detalhamento Completo · {basinStations.length} Réguas INEA RH-VIII
                              </div>
                              <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                                Cotas de Todas as Estações Monitoradas na Bacia
                              </h3>
                            </div>
                            <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                              Ordenado por % de ocupação da calha
                            </span>
                          </div>

                          <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
                            <table className="w-full text-left border-collapse text-xs">
                              <thead className="bg-[#F7F8FA] dark:bg-[#0B1324] text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65 border-b border-[#E5E5E5] dark:border-[#233354]">
                                <tr>
                                  <th className="py-2.5 px-3">Estação / Município</th>
                                  <th className="py-2.5 px-3">Curso d’Água</th>
                                  <th className="py-2.5 px-3 text-right">Cota Atual</th>
                                  <th className="py-2.5 px-3 text-right">Calha / Transbordo</th>
                                  <th className="py-2.5 px-3 text-right">Atenção / Alerta</th>
                                  <th className="py-2.5 px-3 text-right">Chuva 24h</th>
                                  <th className="py-2.5 px-3">Status &amp; Leitura</th>
                                  <th className="py-2.5 px-3 text-right">Fonte</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] bg-white dark:bg-[#14213D]">
                                {basinStations.map((st) => {
                                  const stTone = getCotaToneClasses(st.status, st.nivelNum !== null);
                                  return (
                                    <tr
                                      key={st.key}
                                      className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition-colors"
                                    >
                                      <td className="py-2.5 px-3 whitespace-nowrap">
                                        <div className="font-semibold text-[#14213D] dark:text-white">
                                          {st.nome}
                                        </div>
                                        <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                                          {st.municipio}{st.codigo ? ` · ${st.codigo}` : ''}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 text-slate-700 dark:text-[#E5E5E5]/85 whitespace-nowrap">
                                        {st.curso}
                                      </td>
                                      <td className={`py-2.5 px-3 text-right font-mono font-bold text-sm tabular-nums whitespace-nowrap ${stTone.valueCls}`}>
                                        {st.cotaTxt}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                                        {st.pctCalha !== null ? `${st.pctCalha}%` : '--'} / {st.transbordoTxt}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-500 dark:text-[#E5E5E5]/70">
                                        {st.atencaoTxt} / {st.alertaTxt}
                                      </td>
                                      <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                                        {st.chuva24h !== null ? `${st.chuva24h.toFixed(1)} mm` : '--'}
                                      </td>
                                      <td className="py-2.5 px-3 whitespace-nowrap">
                                        <div className="flex items-center gap-1.5">
                                          <span
                                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase border ${stTone.badgeCls}`}
                                          >
                                            {stTone.label}
                                          </span>
                                          <span className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                                            {st.tendencia}
                                          </span>
                                        </div>
                                        <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/60 mt-0.5">
                                          {st.leitura}
                                        </div>
                                      </td>
                                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                                        <a
                                          href={st.link}
                                          target="_blank"
                                          rel="noreferrer"
                                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#3A73BA] dark:text-sky-400 hover:underline"
                                        >
                                          INEA <ExternalLink className="w-3 h-3" />
                                        </a>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Links rápidos */}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {[
                          { label: 'Painel INEA RH-VIII', url: 'https://alertadecheias.inea.rj.gov.br/dados/macae_e_das_ostras.php' },
                          { label: 'Telemetria INEA RJ', url: 'https://telemetriainea.rj.gov.br/' },
                          { label: 'HidroWeb ANA', url: 'https://www.snirh.gov.br/hidroweb/mapa' },
                          { label: 'INEA Alertas Cheias', url: 'https://www.inea.rj.gov.br/recursos-hidricos/alertas-de-cheias/' },
                          { label: 'Boletim RH-VIII', url: 'https://www.inea.rj.gov.br/recursos-hidricos/boletins-hidrologicos/' },
                        ].map((link) => (
                          <a
                            key={link.label}
                            href={link.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors bg-[#F7F8FA] dark:bg-[#0B1324]"
                          >
                            {link.label} <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                          </a>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                        Rio Jundiá · Bacia Hidrográfica RH-VIII
                      </div>
                      <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white mt-1">
                        Rio das Ostras • Escoamento e Influência de Marés
                      </h2>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                      O Rio Jundiá corta áreas urbanas e rurais de Rio das Ostras, banhando os bairros Cantagalo, Âncora, Cláudio Ribeiro e desaguando em direção à orla costeira.
                    </p>
                    <div className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs space-y-1">
                      <div className="inline-flex items-center gap-1.5 font-semibold text-[#14213D] dark:text-white">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                        Influência das Marés Oceânicas
                      </div>
                      <div className="text-slate-600 dark:text-[#E5E5E5]/75 leading-relaxed">
                        Em marés astronômicas altas (preamar), o refluxo das águas marinhas diminui o gradiente hidráulico do rio, desacelerando o escoamento pluvial e aumentando o tempo de retenção nos leitos.
                      </div>
                    </div>
                  </div>

                  <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 space-y-4">
                    <div className="pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                        Sensor Telemétrico Automático INEA (2241036)
                      </div>
                      <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white mt-1">
                        Escala Oficial de Estágios INEA
                      </h2>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 font-mono text-[11px]">
                      <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2">
                        <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">Normal (&lt; 1,50 m)</div>
                          <div className="text-slate-500 dark:text-[#E5E5E5]/70">Calha segura · Fluxo livre</div>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#3A73BA] mt-1 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">Vigilância (1,50–1,98 m)</div>
                          <div className="text-slate-500 dark:text-[#E5E5E5]/70">Monitoramento contínuo</div>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#FF8244] mt-1 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">Atenção ({rj?.cota_atencao || '1.99 m'})</div>
                          <div className="text-slate-500 dark:text-[#E5E5E5]/70">Prontidão operacional</div>
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2">
                        <span className="w-2 h-2 rounded-full bg-[#FF8244] mt-1 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">Alerta ({rj?.cota_alerta || '2.27 m'})</div>
                          <div className="text-slate-500 dark:text-[#E5E5E5]/70">Risco de alagamentos</div>
                        </div>
                      </div>
                      <div className="sm:col-span-2 p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-start gap-2">
                        <span className="w-2 h-2 rounded-full bg-rose-500 mt-1 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold text-[#14213D] dark:text-white">Transbordo (≥ {rj?.cota_transbordo || '2.84 m'})</div>
                          <div className="text-slate-500 dark:text-[#E5E5E5]/70">Extravasamento da calha</div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Boletim Hidrometeorológico Oficial INEA RH-VIII */}
                {boletimMeta?.inea_boletim_hidrometeorologico && (
                  <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                    <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                      <div>
                        <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                          {boletimMeta.inea_boletim_hidrometeorologico.sala_situacao} · {boletimMeta.inea_boletim_hidrometeorologico.regiao_hidrografica}
                        </div>
                        <h3 className="font-display text-lg font-semibold text-[#14213D] dark:text-white mt-1">
                          {boletimMeta.inea_boletim_hidrometeorologico.titulo}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5 font-mono">
                          {boletimMeta.inea_boletim_hidrometeorologico.publicado_em
                            ? `Publicado INEA: ${boletimMeta.inea_boletim_hidrometeorologico.publicado_em} · `
                            : ''}
                          Coleta: {boletimMeta.inea_boletim_hidrometeorologico.data_coleta}
                          {boletimMeta.inea_boletim_hidrometeorologico.contato_sala_situacao
                            ? ` · Tel: ${boletimMeta.inea_boletim_hidrometeorologico.contato_sala_situacao}`
                            : ''}
                        </p>
                      </div>
                      {boletimMeta.inea_boletim_hidrometeorologico.bulletin_info?.url_pdf && (
                        <a
                          href={boletimMeta.inea_boletim_hidrometeorologico.bulletin_info.url_pdf}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                        >
                          {boletimMeta.inea_boletim_hidrometeorologico.bulletin_info.label} <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                        </a>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {[
                        { key: 'Hoje', item: boletimMeta.inea_boletim_hidrometeorologico.previsao_rh8?.hoje },
                        { key: 'Amanhã', item: boletimMeta.inea_boletim_hidrometeorologico.previsao_rh8?.amanha },
                      ].map(
                        ({ key, item }) =>
                          item && (
                            <div
                              key={key}
                              className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                                <span className="font-semibold text-[#14213D] dark:text-white">
                                  {key} ({item.data}) — {item.intensidade}
                                </span>
                                <span className="font-mono text-[#14213D] dark:text-[#FF8244] font-semibold tabular-nums">
                                  {item.faixa_chuva_mm}
                                  {item.temp_min !== null && item.temp_min !== undefined && item.temp_max !== null && item.temp_max !== undefined
                                    ? ` · ${item.temp_min}°/${item.temp_max}°C`
                                    : ''}
                                </span>
                              </div>
                              <p className="text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{item.condicao}</p>
                              <div className="text-[11px] font-medium text-slate-600 dark:text-[#E5E5E5]/80 pt-1">
                                <span className="text-[#14213D] dark:text-white font-semibold">Rios:</span> {item.comportamento_rios}
                              </div>
                            </div>
                          )
                      )}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* ================= ABA 4: ORLA & PRAIAS ================= */}
        {activeTab === 'orla' && (
          <div className="space-y-8">
            {showSub('mar') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                {(() => {
                  const orlaFresh = formatSourceFreshness(
                    orla?.atualizacao,
                    orla?.fonte_ondas_diarias || orla?.fonte_marinha || 'Marinha do Brasil + Open-Meteo Marine',
                    nowClockMs
                  );
                  const activeOrlaDay: 'd0' | 'd1' | 'd2' = orla?.possui_previsao_por_dia === false ? 'd0' : orlaDay;
                  const dayResumo = orla?.resumo_dias?.[activeOrlaDay];
                  const abrigadaCand = orla?.praias_condicoes?.find((p) =>
                    ['Praia da Tartaruga', 'Praia da Joana', 'Praia da Areia Negra', 'Praia do Bosque'].includes(p.nome)
                  );
                  const oceanicaCand = orla?.praias_condicoes?.find((p) =>
                    ['Praia de Costazul', 'Praia do Mar do Norte', 'Praia Virgem / Itapebussus'].includes(p.nome)
                  );
                  const abrigadasOndas =
                    dayResumo?.abrigadas_ondas || abrigadaCand?.dias?.[activeOrlaDay]?.ondas || 'Atualizando...';
                  const oceanicasOndas =
                    dayResumo?.oceanicas_ondas || oceanicaCand?.dias?.[activeOrlaDay]?.ondas || orla?.mar_ondas || 'Atualizando...';
                  const abrigadasEstado = abrigadaCand?.dias?.[activeOrlaDay]?.estado || 'Calmo';
                  const oceanicasEstado = oceanicaCand?.dias?.[activeOrlaDay]?.estado || 'Moderado';
                  const dayButtons =
                    orla?.possui_previsao_por_dia === false
                      ? (orla?.dias_rotulos || [{ key: 'd0', rotulo: 'Hoje', data_br: '' }]).slice(0, 1)
                      : orla?.dias_rotulos || [
                          { key: 'd0', rotulo: 'Hoje', data_br: '' },
                          { key: 'd1', rotulo: 'Amanhã', data_br: '' },
                          { key: 'd2', rotulo: 'Depois de amanhã', data_br: '' },
                        ];
                  return (
                    <>
                      <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                        <div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                            {orlaFresh.text}
                          </div>
                          <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white mt-1">
                            Condições do Mar &amp; Ondas na Orla
                          </h1>
                          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                            Previsão marítima diária para as praias (Costazul, Joana, Centro, Areia Negra, Bosque, Virgem e enseadas) ·{' '}
                            <strong className="text-[#14213D] dark:text-[#FF8244]">{oceanicasOndas}</strong> ({orla?.status_geral || 'Sem avisos vigentes'})
                          </p>
                          <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                            <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                            enseadas abrigadas (Tartaruga, Joana, Centro, Areia Negra, Bosque, Remanso) seguem com ondas de <strong>{abrigadasOndas}</strong> ({abrigadasEstado.toLowerCase()}); mar aberto (Costazul, Mar do Norte, Virgem) tem ondas de <strong>{oceanicasOndas}</strong> ({oceanicasEstado.toLowerCase()}).
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                          {dayButtons.map((d) => (
                            <button
                              key={d.key}
                              onClick={() => setOrlaDay(d.key as 'd0' | 'd1' | 'd2')}
                              className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                                activeOrlaDay === d.key
                                  ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                                  : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                              }`}
                            >
                              {d.rotulo} {d.data_br ? `(${d.data_br})` : ''}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#14213D] dark:text-white">Enseadas Abrigadas</span>
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                              {abrigadasEstado}
                            </span>
                          </div>
                          <div className="font-mono text-xl sm:text-2xl font-bold text-[#14213D] dark:text-white tabular-nums mt-1">
                            {abrigadasOndas}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                            Tartaruga, Centro, Joana, Areia Negra, Bosque, Remanso e Cemitério
                          </div>
                        </div>
                        <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-semibold text-[#14213D] dark:text-white">Orla Oceânica (Mar Aberto)</span>
                            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                              <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                              {oceanicasEstado}
                            </span>
                          </div>
                          <div className="font-mono text-xl sm:text-2xl font-bold text-[#FF8244] tabular-nums mt-1">
                            {oceanicasOndas}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                            Costazul, Mar do Norte e Virgem / Itapebussus
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}

                <div className="flex items-center justify-end sm:hidden text-[11px] font-mono text-[#C2410C] dark:text-[#FFA06B]">
                  → Deslize a tabela para o lado para ver todas as colunas
                </div>
                <div className="overflow-x-auto rounded-lg border border-[#E5E5E5]/60 dark:border-[#233354]/60">
                  <table className="w-full min-w-[680px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                        <th className="py-3 pr-4 font-medium">Praia / Fisiografia</th>
                        <th className="py-3 px-3 font-medium">Estado do Mar</th>
                        <th className="py-3 px-3 font-medium text-right">Ondas</th>
                        <th className="py-3 pl-4 font-medium">Detalhamento Técnico</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] text-sm">
                      {(orla?.praias_condicoes ?? []).map((p) => {
                        const diaInfo = p.dias[orlaDay];
                        const isWarn = diaInfo.badge === 'warning' || diaInfo.badge === 'danger';
                        return (
                          <tr key={p.nome} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition-colors">
                            <td className="py-3.5 pr-4 align-top">
                              <div className="font-medium text-[#14213D] dark:text-white whitespace-nowrap">{p.nome}</div>
                              <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65">{p.tipo_orla}</div>
                            </td>
                            <td className="py-3.5 px-3 align-top text-xs font-medium whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 text-[#14213D] dark:text-[#E5E5E5]">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${isWarn ? 'bg-[#FF8244]' : 'bg-emerald-500'}`}
                                  aria-hidden="true"
                                />
                                {diaInfo.estado}
                              </span>
                            </td>
                            <td className="py-3.5 px-3 align-top text-right font-mono text-xs text-[#14213D] dark:text-white tabular-nums whitespace-nowrap">
                              {diaInfo.ondas}
                            </td>
                            <td className="py-3.5 pl-4 align-top text-xs text-slate-600 dark:text-[#E5E5E5]/80">{diaInfo.detalhe}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {showSub('mares') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                      {tabuaMares?.orgao_oficial || 'Marinha do Brasil — Centro de Hidrografia da Marinha (CHM / DHN)'}
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white mt-1">
                      Tábua de Marés — {tabuaMares?.estacao || 'Terminal Marítimo de Imbetiba (Macaé - RJ)'}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1 font-mono">
                      Estação CHM #{tabuaMares?.id_estacao_chm || 39} · {tabuaMares?.latitude || '-22° 23\' S'} · {tabuaMares?.longitude || '-041° 46\' W'} · {tabuaMares?.fuso || 'UTC-3 (Brasília)'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {tabuaMares?.url_oficial && (
                      <a
                        href={tabuaMares.url_oficial}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Tábua Completa CHM <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                      </a>
                    )}
                    {tabuaMares?.url_avisos && (
                      <a
                        href={tabuaMares.url_avisos}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Avisos CHM <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Card Destaque: Próxima Maré */}
                {tabuaMares?.proxima_mare && (
                  <div className="p-4 rounded-xl border flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] shadow-xs">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border bg-[#F7F8FA] dark:bg-[#14213D] border-[#E5E5E5] dark:border-[#233354] text-[#FF8244]">
                        {tabuaMares.proxima_mare.tipo === 'PREAMAR' ? (
                          <ArrowUp className="w-5 h-5 stroke-[2.5]" />
                        ) : (
                          <ArrowDown className="w-5 h-5 stroke-[2.5]" />
                        )}
                      </div>
                      <div>
                        <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70 flex items-center gap-1.5">
                          <span className="w-2 h-2 rounded-full bg-[#FF8244] animate-pulse"></span>
                          Próximo Evento Astronômico de Maré
                        </div>
                        <div className="text-base font-bold text-[#14213D] dark:text-white mt-0.5">
                          {tabuaMares.proxima_mare.tipo === 'PREAMAR' ? 'Preia-mar (Maré Alta)' : 'Baixa-mar (Maré Baixa)'} às{' '}
                          <span className="font-mono text-[#FF8244] font-bold">{tabuaMares.proxima_mare.hora}</span> · Cota:{' '}
                          <span className="font-mono text-[#14213D] dark:text-white font-bold">{Number(tabuaMares.proxima_mare.altura).toFixed(1).replace('.', ',')} m</span>
                        </div>
                      </div>
                    </div>
                    <div className="text-xs font-mono px-3 py-1.5 rounded-lg border bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354]">
                      Imbetiba / Rio das Ostras (#39)
                    </div>
                  </div>
                )}

                {/* Marés de Hoje (4 Indicadores Minimalistas) */}
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display text-base font-bold text-[#14213D] dark:text-white flex items-center gap-2">
                      <Waves className="w-4 h-4 text-[#FF8244]" />
                      Eventos de Maré de Hoje ({tabuaMares?.dias?.[0]?.dia_semana || 'Hoje'} · {tabuaMares?.dias?.[0]?.data_br || ''})
                    </h3>
                    <span className="text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                      Grade Astronômica Oficial
                    </span>
                  </div>

                  {tabuaMares?.dias?.[0]?.eventos && tabuaMares.dias[0].eventos.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 font-mono">
                      {tabuaMares.dias[0].eventos.map((ev, idx) => {
                        const isHigh = ev.tipo === 'PREAMAR';
                        return (
                          <div
                            key={idx}
                            className="p-4 rounded-xl border text-center transition-all bg-white dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] shadow-xs"
                          >
                            <div className="flex items-center justify-center gap-1.5 mb-1.5">
                              {isHigh ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold uppercase text-[#FF8244]">
                                  <ArrowUp className="w-3.5 h-3.5 text-[#FF8244] stroke-[2.5]" /> Preia-mar
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                                  <ArrowDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 stroke-[2.5]" /> Baixa-mar
                                </span>
                              )}
                            </div>
                            <div className="text-2xl font-bold text-[#14213D] dark:text-white tabular-nums tracking-tight">
                              {ev.hora}
                            </div>
                            <div className={`text-xs font-bold mt-1 tabular-nums ${isHigh ? 'text-[#FF8244]' : 'text-slate-500 dark:text-[#E5E5E5]/60'}`}>
                              {Number(ev.altura).toFixed(1).replace('.', ',')} m
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-600 dark:text-[#E5E5E5]/80">
                      As previsões astronômicas de maré (preia-mar e baixa-mar) são calculadas pelo Centro de Hidrografia da Marinha (CHM/DHN).
                    </div>
                  )}
                </div>

                {/* Tábua Semanal Completa (Próximos 7 Dias) - Minimalista e Limpa */}
                {tabuaMares?.dias && tabuaMares.dias.length > 0 && (
                  <div className="pt-2 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-[#14213D] dark:text-white flex items-center gap-2">
                        <Calendar className="w-4 h-4 text-[#FF8244]" />
                        Tábua Semanal Completa de Marés (Próximos 7 Dias)
                      </h3>
                      <span className="text-xs font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                        Estação #39 Imbetiba / Macaé e Rio das Ostras
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] shadow-xs">
                      <table className="w-full text-xs font-mono border-collapse">
                        <thead>
                          <tr className="border-b border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D]/60 text-left">
                            <th className="py-3 px-4 font-bold text-[#14213D] dark:text-white">Data / Dia</th>
                            <th className="py-3 px-3 font-bold text-[#14213D] dark:text-white text-center">1ª Maré</th>
                            <th className="py-3 px-3 font-bold text-[#14213D] dark:text-white text-center">2ª Maré</th>
                            <th className="py-3 px-3 font-bold text-[#14213D] dark:text-white text-center">3ª Maré</th>
                            <th className="py-3 px-3 font-bold text-[#14213D] dark:text-white text-center">4ª Maré</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                          {tabuaMares.dias.map((dia, dIdx) => (
                            <tr
                              key={dia.data_iso}
                              className={`${
                                dIdx === 0
                                  ? 'bg-[#F7F8FA]/80 dark:bg-white/[0.04] font-semibold'
                                  : 'hover:bg-[#F7F8FA]/50 dark:hover:bg-white/[0.02]'
                              } transition-colors`}
                            >
                              <td className="py-3 px-4 whitespace-nowrap">
                                <div className="font-bold text-[#14213D] dark:text-white flex items-center gap-2">
                                  <span>{dia.dia_semana}</span>
                                  {dIdx === 0 && (
                                    <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-[#FF8244]/15 text-[#14213D] dark:text-[#FF8244] border border-[#FF8244]/40 font-bold">
                                      Hoje
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">{dia.data_br}</div>
                              </td>
                              {[0, 1, 2, 3].map((evIdx) => {
                                const ev = dia.eventos[evIdx];
                                if (!ev) return <td key={evIdx} className="py-3 px-3 text-center text-slate-400">—</td>;
                                const isHigh = ev.tipo === 'PREAMAR';
                                return (
                                  <td key={evIdx} className="py-3 px-3 text-center whitespace-nowrap">
                                    <span className="inline-flex items-center gap-1.5 text-xs font-mono">
                                      {isHigh ? (
                                        <ArrowUp className="w-3.5 h-3.5 text-[#FF8244] stroke-[2.5]" />
                                      ) : (
                                        <ArrowDown className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 stroke-[2.5]" />
                                      )}
                                      <strong className={`font-bold ${isHigh ? 'text-[#14213D] dark:text-[#FF8244]' : 'text-slate-700 dark:text-slate-200'}`}>
                                        {ev.hora}
                                      </strong>
                                      <span className={`text-[11px] ${isHigh ? 'text-slate-500 dark:text-[#E5E5E5]/70 font-medium' : 'text-slate-400 dark:text-[#E5E5E5]/50'}`}>
                                        ({Number(ev.altura).toFixed(1).replace('.', ',')} m)
                                      </span>
                                    </span>
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {marinhaAvisos && (
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="font-semibold text-[#14213D] dark:text-white">
                        {marinhaAvisos.area} · {marinhaAvisos.forca} ({marinhaAvisos.rajadas})
                      </div>
                      <div className="text-slate-600 dark:text-[#E5E5E5]/80">{marinhaAvisos.validade}</div>
                    </div>
                    {marinhaAvisos.cartas_sinoticas && (
                      <div className="flex flex-wrap items-center gap-2 font-mono">
                        {cartasStale && (
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35 text-[10px]">
                            ⚠ Cache {cartasFreshness.ageLabel} (CHM bloqueado p/ 00HMG/12HMG)
                          </span>
                        )}
                        {marinhaAvisos.cartas_sinoticas.map((c) => (
                          <a
                            key={c.horario}
                            href={c.imagem_local ? `${SITE_BASE}/${c.imagem_local}` : c.url}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1 rounded border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                          >
                            Carta {c.fonte ? `${c.fonte} ` : ''}{c.horario}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {showSub('balnear') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                      <span>{balneabilidade?.orgao || 'INEA'} · Coleta oficial: {balneabilidade?.data_amostragem || balneabilidade?.data_boletim || 'Indisponível'} · CONAMA nº 274/2000</span>
                      {balnearFreshness.isStaleOver24h ? (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-semibold bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                          Fonte INEA desatualizada ({balnearFreshness.ageLabel} — sem novo boletim semanal desde {balneabilidade?.data_amostragem || balneabilidade?.data_boletim})
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10.5px] font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Boletim semanal recente ({balnearFreshness.ageLabel})
                        </span>
                      )}
                    </div>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      dos {balnearSummary.total} pontos monitorados pelo INEA em Rio das Ostras, {balnearSummary.proprias.length} ({balnearSummary.pctProprias}%) constam como próprios para banho na última coleta oficial ({balneabilidade?.data_amostragem || balneabilidade?.data_coleta_br || balneabilidade?.data_boletim || '24/11/2026'}). Evite banho próximo a galerias pluviais após chuvas.
                    </p>
                    <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white mt-1">
                      Balneabilidade Oficial das Praias ({balnearSummary.proprias.length} de {balnearSummary.total} Próprias — {balnearSummary.pctProprias}%)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-1">
                      Página oficial de referência:{' '}
                      <a
                        href={balneabilidade?.url_portal_inea || 'https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/'}
                        target="_blank"
                        rel="noreferrer"
                        className="underline hover:text-[#FF8244] text-[#14213D] dark:text-[#FF8244] font-medium transition-colors"
                      >
                        inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/
                      </a>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href={balneabilidade?.url_portal_inea || 'https://www.inea.rj.gov.br/ar-agua-e-solo/balneabilidade-das-praias/'}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#FF8244] text-[#14213D] hover:bg-[#FF8244]/90 shadow-sm transition-colors"
                    >
                      Portal Oficial INEA <ExternalLink className="w-3.5 h-3.5 text-[#14213D]" />
                    </a>
                    {balneabilidade?.url_boletim_pdf && (
                      <a
                        href={balneabilidade.url_boletim_pdf}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Boletim Semanal PDF <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                      </a>
                    )}
                    {balneabilidade?.url_seirhi && (
                      <a
                        href={balneabilidade.url_seirhi}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        SEIRHI INEA <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Resumo Próprias vs Impróprias + Critério CONAMA */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#14213D] dark:text-white">Praias Próprias para Banho</span>
                      <span className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                        {balnearSummary.proprias.length} ({balnearSummary.pctProprias}%)
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed text-[11px]">
                      {balnearSummary.proprias.map((p) => p.praia.replace('Praia ', '').replace('da ', '').replace('das ', '').replace('do ', '')).join(', ')}
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[#14213D] dark:text-white">Praias Impróprias / Atenção</span>
                      <span className="inline-flex items-center gap-1.5 font-mono font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                        <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
                        {balnearSummary.improprias.length} ({balnearSummary.pctImproprias}%)
                      </span>
                    </div>
                    <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed text-[11px]">
                      {balnearSummary.improprias.map((p) => `${p.praia} (${p.localizacao})`).join(' · ')}
                    </p>
                  </div>

                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="font-semibold text-[#14213D] dark:text-[#FF8244]">Critério CONAMA nº 274/2000</div>
                    <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed text-[11px]">
                      Próprio se Enterococos ≤ 100 NMP/100 mL em ao menos 4 das últimas 5 coletas e &lt; 400 NMP/100 mL na coleta mais recente.
                    </p>
                  </div>
                </div>

                {balneabilidade?.observacao_tecnica && (
                  <div className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5] flex items-center gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-[#FF8244] shrink-0" />
                    <div>
                      <strong className="text-[#14213D] dark:text-white font-semibold">Recomendação Oficial do INEA:</strong> {balneabilidade.observacao_tecnica}
                    </div>
                  </div>
                )}

                {/* Mapa Oficial de Balneabilidade do INEA (Boletim Oficial PDF) */}
                <div className="p-4 sm:p-5 rounded-xl border bg-white dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] shadow-xs space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <MapPin className="w-4 h-4 text-[#FF8244]" />
                        <h3 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white">
                          Mapa Oficial de Balneabilidade de Rio das Ostras — INEA
                        </h3>
                        <span
                          className={`text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded border ${
                            balnearFreshness.isStaleOver24h
                              ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/35'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/20'
                          }`}
                        >
                          Coleta: {balneabilidade?.data_amostragem || balneabilidade?.data_coleta_br || balneabilidade?.data_boletim || '24/11/2026'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                        Extrato cartográfico oficial publicado no Boletim Estadual de Balneabilidade (INEA / SEIRHI)
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <a
                        href={`${SITE_BASE}/img/inea_mapa_balneabilidade.png`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Ampliar Imagem <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                      </a>
                      {balneabilidade?.url_boletim_pdf && (
                        <a
                          href={balneabilidade.url_boletim_pdf}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#FF8244] text-[#14213D] hover:bg-[#FF8244]/90 shadow-sm transition-colors"
                        >
                          Boletim PDF Completo <ExternalLink className="w-3.5 h-3.5 text-[#14213D]" />
                        </a>
                      )}
                    </div>
                  </div>

                  <div className="relative flex justify-center items-center bg-slate-50 dark:bg-black/25 rounded-lg p-2 sm:p-4 border border-[#E5E5E5] dark:border-[#233354] overflow-hidden">
                    <img
                      src={`${SITE_BASE}/img/inea_mapa_balneabilidade.png`}
                      alt="Mapa Oficial de Balneabilidade de Rio das Ostras extraído do Boletim do INEA"
                      className="max-h-[580px] w-auto max-w-full object-contain rounded-md shadow-xs transition hover:scale-[1.01]"
                      loading="lazy"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 px-1 pt-1 gap-2">
                    <div className="flex items-center gap-4">
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 inline-block" />
                        <strong className="text-emerald-700 dark:text-emerald-400">Verde:</strong> Própria para banho
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-rose-500 inline-block" />
                        <strong className="text-rose-700 dark:text-rose-400">Vermelho:</strong> Imprópria / Não recomendada
                      </span>
                    </div>
                    <span>Fonte: Boletim Oficial de Balneabilidade do Estado do RJ — Página 13</span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                        <th className="py-3 pr-4 font-medium">Código INEA</th>
                        <th className="py-3 px-3 font-medium">Praia</th>
                        <th className="py-3 px-3 font-medium">Localização da Coleta</th>
                        <th className="py-3 px-3 font-medium">Última Amostragem</th>
                        <th className="py-3 pl-4 font-medium">Situação</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] text-sm">
                      {(balneabilidade?.pontos ?? []).map((pt) => {
                        const isPropria = pt.status === 'PRÓPRIA';
                        return (
                          <tr key={pt.codigo_seirhi || pt.codigo} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition-colors">
                            <td className="py-3 pr-4 align-top font-mono text-xs text-slate-500 dark:text-[#E5E5E5]/70 whitespace-nowrap">{pt.codigo}</td>
                            <td className="py-3 px-3 align-top font-medium text-[#14213D] dark:text-white whitespace-nowrap">{pt.praia}</td>
                            <td className="py-3 px-3 align-top text-xs text-slate-600 dark:text-[#E5E5E5]/80">{pt.localizacao}</td>
                            <td className="py-3 px-3 align-top font-mono text-xs text-slate-500 dark:text-[#E5E5E5]/70 whitespace-nowrap">
                              {pt.data_coleta_br || balneabilidade?.data_amostragem || balneabilidade?.data_boletim || '24/11/2026'}
                            </td>
                            <td className="py-3 pl-4 align-top text-xs font-medium whitespace-nowrap">
                              {isPropria ? (
                                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                                  PRÓPRIA
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20">
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" aria-hidden="true" />
                                    IMPRÓPRIA
                                  </span>
                                  {pt.motivo && (
                                    <p className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/60 max-w-[220px] whitespace-normal leading-tight">
                                      {pt.motivo}
                                    </p>
                                  )}
                                </div>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Segurança na Orla & Navegantes */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-4 border-t border-[#E5E5E5] dark:border-[#233354] text-xs">
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="font-semibold text-[#14213D] dark:text-white">Segurança na Orla & Banhistas</div>
                    <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                      Respeite sempre as bandeiras de sinalização fixadas pelos guarda-vidas. Em caso de maré alta ou ondas superiores a 1,5 metro, evite banho nas áreas de costão e canais de correntes de retorno (Costazul e Praiamar).
                    </p>
                  </div>
                  <div className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                    <div className="font-semibold text-[#14213D] dark:text-white">Apoio a Navegantes & Embarcações (Capitania dos Portos / CHM)</div>
                    <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                      Pequenas embarcações e praticantes de esportes náuticos devem consultar os avisos de mau tempo da Capitania dos Portos antes de se fazer ao mar, especialmente com ventos de quadrante Sudoeste/Sul.
                    </p>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* ================= ABA 5: ALERTAS & SINÓTICO ================= */}
        {activeTab === 'alertas' && (
          <div className="space-y-8">
            {showSub('avisos') && (
              <section className="space-y-5">
                <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white">
                      Alertas Meteorológicos Oficiais Vigentes
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                      Alertas oficiais vigentes (Brasília UTC-3): Marinha do Brasil (CHM / METAREA V) &amp; INMET · {pageFreshness.text}
                    </p>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      {hasAlertaVigenteHoje
                        ? 'há aviso meteorológico ou marítimo vigente hoje — redobre atenção em áreas abertas, costeiras ou com risco de alagamento.'
                        : 'não há alertas críticos ativos agora para Rio das Ostras; se houver avisos futuros abaixo, são monitoramentos preventivos.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => refreshAlertasLive()}
                    disabled={syncingMarinha}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 text-[#FF8244] ${syncingMarinha ? 'animate-spin' : ''}`} />
                    <span>{syncingMarinha ? 'Sincronizando CHM & INMET...' : 'Atualizar Avisos'}</span>
                  </button>
                </div>

                {/* Banner de Garantia de Sincronia Oficial (INMET & Marinha CHM) */}
                <div className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs text-slate-700 dark:text-[#E5E5E5] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2 min-w-0">
                    <Info className="w-4 h-4 text-[#FF8244] shrink-0 mt-0.5" />
                    <div className="space-y-0.5">
                      <div>
                        <strong className="text-[#14213D] dark:text-white">Sincronização Oficial em Tempo Real (INMET &amp; Marinha CHM):</strong>{' '}
                        Os avisos de mau tempo da Marinha do Brasil e os alertas do INMET seguem rigorosamente os horários originais de vigência (Brasília UTC-3).
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 flex flex-wrap gap-x-3 gap-y-0.5">
                        {marinhaAvisos?.atualizacao_brt && (
                          <span>
                            Marinha CHM: <span className="text-[#14213D] dark:text-white font-semibold">{marinhaAvisos.atualizacao_brt}</span>
                          </span>
                        )}
                        {lastAlertsSyncBrt && (
                          <span>
                            INMET / Portal Ao Vivo: <span className="text-[#14213D] dark:text-white font-semibold">{lastAlertsSyncBrt} BRT</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 shrink-0 text-[11px]">
                    <a
                      href={marinhaAvisos?.fonte_url || 'https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo'}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-[#FF8244] hover:underline"
                    >
                      Portal Marinha (CHM) <ExternalLink className="w-3 h-3" />
                    </a>
                    <span className="text-slate-300 dark:text-slate-600">|</span>
                    <a
                      href="https://alertas2.inmet.gov.br/"
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-[#FF8244] hover:underline"
                    >
                      Portal INMET Alertas <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {/* Seletor Rápido de Localidade (INMET RJ + Marinha CHM — vigentes hoje e programados emitidos) */}
                {(inmetAvisosDoDia.length > 0 || inmetAvisosFuturos.length > 0 || marinhaListaAtiva.length > 0 || marinhaListaFuturos.length > 0) && (() => {
                  const allInmetEmitidos = [...inmetAvisosDoDia, ...inmetAvisosFuturos];
                  const allMarinhaEmitidos = [...marinhaListaAtiva, ...marinhaListaFuturos];
                  const inmetOstras = allInmetEmitidos.filter((a) => a.eh_direto_ostras === true).length;
                  const inmetOutros = allInmetEmitidos.filter((a) => a.eh_direto_ostras !== true).length;
                  const marDelta = allMarinhaEmitidos.filter((a) => a.eh_area_delta !== false).length;
                  const marOutros = allMarinhaEmitidos.filter((a) => a.eh_area_delta === false).length;
                  const totalTodos = allInmetEmitidos.length + allMarinhaEmitidos.length;
                  const totalOstras = inmetOstras + marDelta;
                  const totalOutros = inmetOutros + marOutros;
                  return (
                    <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70 font-medium text-[11px]">
                        Visualizar abrangência:
                      </span>
                      <button
                        type="button"
                        onClick={() => setAlertaFiltroLocal('todos')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer border ${
                          alertaFiltroLocal === 'todos'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-black border-[#14213D] dark:border-[#FF8244] shadow-xs'
                            : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                        }`}
                      >
                        Todos os Alertas ({totalTodos})
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertaFiltroLocal('ostras')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border flex items-center gap-1.5 ${
                          alertaFiltroLocal === 'ostras'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] shadow-xs'
                            : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                        }`}
                      >
                        <MapPin className="w-3.5 h-3.5 text-[#FF8244]" />
                        Rio das Ostras &amp; Área Delta ({totalOstras})
                      </button>
                      <button
                        type="button"
                        onClick={() => setAlertaFiltroLocal('outros')}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer border flex items-center gap-1.5 ${
                          alertaFiltroLocal === 'outros'
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] shadow-xs'
                            : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                        }`}
                      >
                        <AlertTriangle className="w-3.5 h-3.5 text-[#FF8244]" />
                        Outras Regiões / Áreas ({totalOutros})
                      </button>
                    </div>
                  );
                })()}

                {/* BLOCO 1: AVISOS OFICIAIS DE MAU TEMPO DA MARINHA DO BRASIL (CHM / SMM) */}
                {(() => {
                  const nowUtcMs = Date.now();
                  const filterMarinhaByLocal = (list: MarinhaAvisoItem[]) =>
                    list.filter((av) => {
                      const isDelta = av.eh_area_delta !== false;
                      if (alertaFiltroLocal === 'ostras') return isDelta;
                      if (alertaFiltroLocal === 'outros') return !isDelta;
                      return true;
                    });
                  const filteredMarinha = filterMarinhaByLocal(marinhaListaAtiva);
                  const filteredMarinhaFuturos = filterMarinhaByLocal(marinhaListaFuturos);

                  const renderMarinhaCard = (av: MarinhaAvisoItem, idx: number, isFuturo: boolean) => {
                    const isDelta = av.eh_area_delta !== false;
                    const iniMs = av.inicio_utc ? Date.parse(av.inicio_utc) : NaN;
                    const isVigenteAgora = !isFuturo && (Number.isNaN(iniMs) ? av.status_vigencia !== 'Programado' : nowUtcMs >= iniMs);
                    const marinhaVigenciaLabel = isVigenteAgora
                      ? 'Vigente Agora'
                      : av.inicio_br
                        ? `${isFuturo ? 'Programado p/' : 'Inicia'} ${av.inicio_br.replace(' às ', ' ')}`
                        : 'Programado';
                    const borderAccent = isFuturo
                      ? (isDelta ? 'border-l-4 border-l-[#FF8244] shadow-xs' : 'border-l-4 border-l-amber-500/80 dark:border-l-amber-500/60 opacity-95')
                      : (isDelta ? 'border-l-4 border-l-emerald-500 shadow-xs' : 'border-l-4 border-l-amber-500/80 dark:border-l-amber-500/60 opacity-95');

                    return (
                      <article
                        key={`${isFuturo ? 'chm-fut' : 'chm'}-${av.numero || 'av'}-${idx}`}
                        className={`bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] ${borderAccent} rounded-xl p-4 flex flex-col justify-between gap-2.5`}
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase bg-[#14213D] text-white dark:bg-[#0B1324] border border-[#14213D] dark:border-[#233354]">
                                MARINHA · CHM
                              </span>
                              <span className="font-mono text-xs text-[#FF8244] font-semibold">
                                Nº {av.numero || '--'}
                              </span>
                              {isDelta ? (
                                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border border-[#E5E5E5] dark:border-[#233354] inline-flex items-center gap-1">
                                  <MapPin className="w-3 h-3 text-[#FF8244] shrink-0" />
                                  Área Delta · Rio das Ostras
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-500 dark:text-[#E5E5E5]/70 border border-[#E5E5E5] dark:border-[#233354] inline-flex items-center gap-1">
                                  <Compass className="w-3 h-3 text-slate-400 shrink-0" />
                                  {av.area_grupo || 'Outra Área'}
                                </span>
                              )}
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] border shrink-0 ${
                                isVigenteAgora
                                  ? 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#FF8244] border-[#FF8244]/50 font-bold'
                                  : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] font-medium'
                              }`}
                            >
                              {marinhaVigenciaLabel}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-display text-base font-semibold leading-snug text-[#14213D] dark:text-white">
                              {av.tipo} — {av.forca || 'AVISO CHM'}
                            </h3>
                            {(av.inicio_br || av.fim_br) && (
                              <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 bg-[#F7F8FA] dark:bg-[#0B1324] px-2 py-0.5 rounded border border-[#E5E5E5] dark:border-[#233354] shrink-0">
                                <Clock className="w-3 h-3 text-[#FF8244]" />
                                <span>{(av.inicio_br || '--').replace(' às ', ' ')}</span>
                                <span className="text-slate-400">→</span>
                                <span>{(av.fim_br || '--').replace(' às ', ' ')}</span>
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-2 gap-3 text-xs pt-0.5">
                            <div className="px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-0.5">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/60">Vento / Rajadas</div>
                              <div className="font-mono text-sm font-bold text-[#14213D] dark:text-white leading-snug">{av.rajadas || '--'}</div>
                            </div>
                            <div className="px-3.5 py-2.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-0.5">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/60">Mar / Ondas</div>
                              <div className="font-mono text-sm font-bold text-[#14213D] dark:text-white leading-snug">{av.mar_ondas || av.ondas || '--'}</div>
                            </div>
                          </div>

                          <div className="flex items-start gap-1.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/80">
                            {isDelta ? (
                              <MapPin className="w-3.5 h-3.5 text-[#FF8244] shrink-0 mt-0.5" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                            )}
                            <span className="leading-snug">
                              <strong className="text-[#14213D] dark:text-white">Área:</strong> {av.area}
                              {av.areas_abrangidas && av.areas_abrangidas.length > 1 ? ` (${av.areas_abrangidas.join(' · ')})` : ''}
                              {!isDelta ? ' (fora de Rio das Ostras)' : ''}
                            </span>
                          </div>

                          {(av.restricao || av.texto) && (
                            <details className="group rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/85">
                              <summary className="cursor-pointer select-none flex items-center justify-between gap-2 font-semibold text-[#14213D] dark:text-white list-none [&::-webkit-details-marker]:hidden">
                                <span>Orientação &amp; Boletim Oficial (SMM)</span>
                                <span className="font-mono text-[10px] text-[#FF8244] group-open:hidden">+ Ver texto</span>
                                <span className="font-mono text-[10px] text-slate-400 hidden group-open:inline">− Ocultar</span>
                              </summary>
                              <div className="mt-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354] space-y-1.5 leading-relaxed">
                                {av.restricao && <p>{av.restricao}</p>}
                                {av.texto && (
                                  <div className="font-mono text-[10.5px] text-slate-600 dark:text-[#E5E5E5]/80 bg-white dark:bg-[#14213D]/60 p-2 rounded border border-[#E5E5E5] dark:border-[#233354]">
                                    {av.texto}
                                  </div>
                                )}
                              </div>
                            </details>
                          )}
                        </div>

                        <div className="pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                          <span>{av.emissao ? `Emissão CHM: ${av.emissao}` : av.validade || 'SMM / Marinha do Brasil'}</span>
                          <a
                            href={av.fonte_url || marinhaAvisos?.fonte_url || 'https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo'}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#14213D] dark:text-[#FF8244] hover:underline shrink-0"
                          >
                            Ver na Marinha <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                          </a>
                        </div>
                      </article>
                    );
                  };

                  return (
                    <div className="space-y-4">
                      <div className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Waves className="w-4 h-4 text-[#FF8244]" />
                            <h2 className="font-display text-base sm:text-lg font-semibold text-[#14213D] dark:text-white">
                              Marinha do Brasil — Avisos de Mau Tempo (CHM / METAREA V)
                            </h2>
                          </div>
                          {marinhaAvisos?.cartas_sinoticas && (
                            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px]">
                              {marinhaAvisos.cartas_sinoticas.map((c) => (
                                <a
                                  key={c.horario}
                                  href={c.imagem_local ? `${SITE_BASE}/${c.imagem_local}` : c.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                                >
                                  Carta {c.fonte ? `${c.fonte} ` : ''}{c.horario} <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                                </a>
                              ))}
                            </div>
                          )}
                        </div>

                        {marinhaAvisos?.cartas_sinoticas && marinhaAvisos.cartas_sinoticas.length > 0 && (
                          <details className="group rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] p-3 text-xs">
                            <summary className="cursor-pointer select-none flex flex-wrap items-center justify-between gap-2 font-semibold text-[#14213D] dark:text-white list-none [&::-webkit-details-marker]:hidden">
                              <span className="flex items-center gap-2">
                                {cartasStale
                                  ? `Cartas Sinóticas (${marinhaAvisos.cartas_sinoticas[0]?.fonte || 'INMET'} · cache: ${marinhaAvisos.cartas_sinoticas[0]?.horario || '—'})`
                                  : `Cartas Sinóticas Oficiais — ${marinhaAvisos.cartas_sinoticas[0]?.fonte || 'INMET'} (${marinhaAvisos.cartas_sinoticas.length} últimas · 00HMG/12HMG)`}
                                {cartasStale && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                                    ⚠ Desatualizada ({cartasFreshness.ageLabel} · ciclos 00HMG/12HMG bloqueados)
                                  </span>
                                )}
                                {marinhaAvisos.cartas_sinoticas_resumo?.frente_fria_ativa_rj_delta && !cartasStale && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800/50">
                                    Frente Fria RJ/Delta ({marinhaAvisos.cartas_sinoticas_resumo.frente_fria_dist_atual_km ?? '--'} km)
                                  </span>
                                )}
                              </span>
                              <span className="font-mono text-[10px] text-[#FF8244] group-open:hidden">+ Ver cartas &amp; análise sinótica</span>
                              <span className="font-mono text-[10px] text-slate-400 hidden group-open:inline">− Ocultar cartas</span>
                            </summary>
                            <div className="mt-3 pt-3 border-t border-[#E5E5E5] dark:border-[#233354] space-y-3">
                              {marinhaAvisos.cartas_sinoticas_resumo?.evolucao_sinotica && (
                                <p className="text-[11px] leading-relaxed text-slate-600 dark:text-[#E5E5E5]/85">
                                  {marinhaAvisos.cartas_sinoticas_resumo.evolucao_sinotica}
                                </p>
                              )}
                              {marinhaAvisos.cartas_sinoticas_resumo?.portal_url && !marinhaAvisos.cartas_sinoticas_resumo?.portal_bloqueado_cloudflare && (
                                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                  Fonte oficial: {marinhaAvisos.cartas_sinoticas_resumo.fonte_cartas || 'INMET (Análise Sinótica Oficial)'} ·{' '}
                                  <a
                                    href={marinhaAvisos.cartas_sinoticas_resumo.portal_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline text-[#FF8244] hover:opacity-80"
                                  >
                                    Abrir INMET AnaliseSituacaoAtual ↗
                                  </a>
                                </p>
                              )}
                              {marinhaAvisos.cartas_sinoticas_resumo?.portal_bloqueado_cloudflare && (
                                <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                                  {cartasStale
                                    ? `⚠ Portal CHM da Marinha (cartas-sinoticas) exige verificação anti-bot Cloudflare (HTTP 403), bloqueando a coleta automática dos ciclos de 00HMG e 12HMG. Exibindo o último cache (${marinhaAvisos.cartas_sinoticas[0]?.horario || '—'} · ${cartasFreshness.ageLabel}).`
                                    : 'Portal CHM protegido por desafio anti-bot (Cloudflare); exibição sincronizada localmente a partir das duas últimas cartas.'}{' '}
                                  <a
                                    href={marinhaAvisos.cartas_sinoticas_resumo?.portal_url || 'https://www.marinha.mil.br/chm/dados-do-smm-cartas-sinoticas/cartas-sinoticas'}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="underline text-[#FF8244] hover:opacity-80"
                                  >
                                    Abrir portal CHM ↗
                                  </a>
                                </p>
                              )}
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                {marinhaAvisos.cartas_sinoticas.slice(0, 2).map((c, idx) => (
                                  <div key={c.arquivo || `${c.horario}-${idx}`} className="rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] p-2.5 space-y-2">
                                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        Carta {idx === 0 ? 'Mais Recente' : 'Anterior'}: {c.horario}
                                      </span>
                                      {c.analise?.frente_fria_dist_rj_km !== undefined && c.analise?.frente_fria_dist_rj_km !== null && (
                                        <span className="text-slate-500 dark:text-slate-300">
                                          Frente a ~{Math.round(Number(c.analise.frente_fria_dist_rj_km))} km
                                        </span>
                                      )}
                                    </div>
                                    {c.imagem_local && (
                                      <a href={`${SITE_BASE}/${c.imagem_local}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-[#E5E5E5] dark:border-[#233354] cursor-zoom-in">
                                        <img
                                          src={`${SITE_BASE}/${c.imagem_local}`}
                                          alt={`Carta Sinótica ${c.fonte || 'INMET'} ${c.data_carta || ''} ${c.horario}`}
                                          loading="lazy"
                                          className="w-full h-56 object-contain bg-white"
                                        />
                                      </a>
                                    )}
                                    {c.analise?.descricao_oficial && (
                                      <details className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/70">
                                        <summary className="cursor-pointer font-mono text-[#FF8244] hover:underline">
                                          Ler análise sinótica oficial ({c.analise.responsavel || c.fonte || 'INMET'})
                                        </summary>
                                        <p className="mt-1.5 leading-relaxed text-justify text-slate-600 dark:text-[#E5E5E5]/80">
                                          {c.analise.descricao_oficial}
                                        </p>
                                      </details>
                                    )}
                                    {c.analise?.resumo_tecnico && (
                                      <p className="text-[10.5px] leading-snug text-slate-600 dark:text-[#E5E5E5]/80">
                                        {c.analise.resumo_tecnico}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          </details>
                        )}
                        {filteredMarinha.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {filteredMarinha.map((av, idx) => renderMarinhaCard(av, idx, false))}
                          </div>
                        ) : (
                          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 text-xs sm:text-sm text-slate-600 dark:text-[#E5E5E5]/85 flex flex-wrap items-center justify-between gap-3">
                            <div>
                              {alertaFiltroLocal === 'outros'
                                ? 'Sem avisos de mau tempo da Marinha vigentes hoje em outras áreas.'
                                : 'Sem avisos de mau tempo da Marinha vigentes hoje para a Área Delta.'}
                            </div>
                            <a
                              href={marinhaAvisos?.fonte_url || 'https://www.marinha.mil.br/chm/dados-do-smm-avisos-de-mau-tempo/avisos-de-mau-tempo'}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 font-mono text-xs text-[#14213D] dark:text-[#FF8244] hover:underline"
                            >
                              Consultar Portal CHM <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                            </a>
                          </div>
                        )}
                      </div>

                      {filteredMarinhaFuturos.length > 0 && (
                        <div className="space-y-3 pt-1">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Calendar className="w-4 h-4 text-[#FF8244]" />
                              <h3 className="font-display text-sm sm:text-base font-semibold text-[#14213D] dark:text-white">
                                Marinha do Brasil — Avisos Emitidos para os Próximos Dias
                              </h3>
                            </div>
                            <span className="text-[11px] font-mono text-[#FF8244] font-semibold">
                              {filteredMarinhaFuturos.length} aviso{filteredMarinhaFuturos.length === 1 ? '' : 's'} programado{filteredMarinhaFuturos.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {filteredMarinhaFuturos.map((av, idx) => renderMarinhaCard(av, idx, true))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* BLOCO 2: AVISOS METEOROLÓGICOS OFICIAIS DO INMET */}
                {(() => {
                  const nowMs = Date.now();
                  const filterInmetByLocal = (list: InmetAviso[]) =>
                    list.filter((av) => {
                      if (alertaFiltroLocal === 'ostras') return av.eh_direto_ostras === true;
                      if (alertaFiltroLocal === 'outros') return av.eh_direto_ostras !== true;
                      return true;
                    });
                  const sortedInmetHoje = filterInmetByLocal(inmetAvisosDoDia)
                    .slice()
                    .sort((a, b) => {
                      const rA = parseInmetAvisoRangeBrt(a as any);
                      const rB = parseInmetAvisoRangeBrt(b as any);
                      const startA = Number.isNaN(rA.startMs) ? 0 : rA.startMs;
                      const startB = Number.isNaN(rB.startMs) ? 0 : rB.startMs;
                      if (startA !== startB) return startA - startB;
                      const ostrasA = a.eh_direto_ostras === true ? 1 : 0;
                      const ostrasB = b.eh_direto_ostras === true ? 1 : 0;
                      if (ostrasA !== ostrasB) return ostrasB - ostrasA;
                      return (Number(a.id) || 0) - (Number(b.id) || 0);
                    });
                  const filteredInmetFuturos = filterInmetByLocal(inmetAvisosFuturos);

                  const renderInmetCard = (av: InmetAviso, isFuturo: boolean) => {
                    const { iniIso, iniHm, startMs } = parseInmetAvisoRangeBrt(av as any);
                    let vigenciaLabel = 'Vigente Agora';
                    let vigenciaBadgeClass = 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#FF8244] border-[#FF8244]/50 font-bold';
                    if (isFuturo || (!Number.isNaN(startMs) && nowMs < startMs)) {
                      const dataCurta = iniIso ? `${iniIso.slice(8, 10)}/${iniIso.slice(5, 7)}` : '';
                      vigenciaLabel =
                        iniIso && iniIso !== todayBrtIso
                          ? `Programado p/ ${dataCurta} · ${iniHm}h`
                          : `Inicia hoje · ${iniHm}h`;
                      vigenciaBadgeClass = 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] font-medium';
                    }
                    const borderClass = isFuturo
                      ? (av.eh_direto_ostras === true ? 'border-l-4 border-l-[#FF8244] shadow-xs' : 'border-l-4 border-l-amber-500/80 dark:border-l-amber-500/60 opacity-95')
                      : (av.eh_direto_ostras === true ? 'border-l-4 border-l-emerald-500 shadow-xs' : 'border-l-4 border-l-amber-500/80 dark:border-l-amber-500/60 opacity-95');

                    return (
                      <article
                        key={`${isFuturo ? 'fut-' : ''}${av.id}`}
                        className={`bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] ${borderClass} rounded-xl p-4 flex flex-col justify-between gap-2.5`}
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-1.5 pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold uppercase bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white">
                                INMET
                              </span>
                              <span className="font-mono text-xs text-[#FF8244] font-semibold">
                                Nº {av.id}
                              </span>
                              {av.eh_direto_ostras === true ? (
                                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border border-[#E5E5E5] dark:border-[#233354] inline-flex items-center gap-1">
                                  <MapPin className="w-3 h-3 text-[#FF8244] shrink-0" />
                                  Rio das Ostras
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-500 dark:text-[#E5E5E5]/70 border border-[#E5E5E5] dark:border-[#233354] inline-flex items-center gap-1">
                                  <AlertTriangle className="w-3 h-3 text-slate-400 shrink-0" />
                                  Outras Regiões RJ
                                </span>
                              )}
                              <span className={`px-1.5 py-0.5 rounded font-mono text-[10px] border ${vigenciaBadgeClass}`}>
                                {vigenciaLabel}
                              </span>
                            </div>
                            <span className="font-mono text-[11px] font-semibold text-slate-600 dark:text-[#FF8244] shrink-0">
                              {av.cor_badge || 'Alerta Oficial'}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-display text-base font-semibold leading-snug text-[#14213D] dark:text-white">
                              {av.descricao} — {av.severidade}
                            </h3>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-slate-600 dark:text-[#E5E5E5]/80 bg-[#F7F8FA] dark:bg-[#0B1324] px-2 py-0.5 rounded border border-[#E5E5E5] dark:border-[#233354] shrink-0">
                              <Clock className="w-3 h-3 text-[#FF8244]" />
                              <span>{av.inicio_formatado || av.inicio}</span>
                              <span className="text-slate-400">→</span>
                              <span>{av.fim_formatado || av.fim}</span>
                            </span>
                          </div>

                          {(av.riscos || []).length > 0 && (
                            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-snug">
                              <strong className="text-[#14213D] dark:text-white">Riscos:</strong>{' '}
                              {(av.riscos || []).join(' ')}
                            </p>
                          )}

                          {(av.instrucoes || []).length > 0 && (
                            <details className="group rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] px-2.5 py-1.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/85">
                              <summary className="cursor-pointer select-none flex items-center justify-between gap-2 font-semibold text-[#14213D] dark:text-white list-none [&::-webkit-details-marker]:hidden">
                                <span>Defesa Civil 199 · Orientações ({(av.instrucoes || []).length})</span>
                                <span className="font-mono text-[10px] text-[#FF8244] group-open:hidden">+ Ver orientações</span>
                                <span className="font-mono text-[10px] text-slate-400 hidden group-open:inline">− Ocultar</span>
                              </summary>
                              <ul className="mt-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354] space-y-1 text-slate-500 dark:text-[#E5E5E5]/75 leading-relaxed">
                                {(av.instrucoes || []).map((ins, i) => (
                                  <li key={i}>• {ins}</li>
                                ))}
                              </ul>
                            </details>
                          )}
                        </div>

                        <div className="pt-1.5 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                          <span>
                            {av.eh_direto_ostras === true
                              ? 'Polígono oficial abrange Rio das Ostras'
                              : 'Outras regiões do RJ (não inclui Rio das Ostras)'}
                          </span>
                          <a
                            href={`https://alertas2.inmet.gov.br/${av.id}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[#14213D] dark:text-[#FF8244] hover:underline shrink-0"
                          >
                            Ver detalhes no INMET <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                          </a>
                        </div>
                      </article>
                    );
                  };

                  return (
                    <div className="space-y-4 pt-2">
                      <div className="space-y-3">
                        <div className="flex items-center gap-2">
                          <ShieldAlert className="w-4 h-4 text-[#FF8244]" />
                          <h2 className="font-display text-base sm:text-lg font-semibold text-[#14213D] dark:text-white">
                            INMET — Avisos Meteorológicos Vigentes
                          </h2>
                        </div>
                        {sortedInmetHoje.length > 0 ? (
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {sortedInmetHoje.map((av) => renderInmetCard(av, false))}
                          </div>
                        ) : (
                          <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 text-sm text-slate-600 dark:text-[#E5E5E5]/80">
                            {inmetAvisosDoDia.length > 0
                              ? 'Sem avisos do INMET para hoje no filtro selecionado.'
                              : 'Sem avisos ativos no INMET para hoje no momento.'}
                          </div>
                        )}
                      </div>

                      {filteredInmetFuturos.length > 0 && (
                        <div className="space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Calendar className="w-4 h-4 text-[#FF8244]" />
                              <h3 className="font-display text-base sm:text-lg font-semibold text-[#14213D] dark:text-white">
                                INMET — Alertas Programados para os Próximos Dias
                              </h3>
                            </div>
                            <span className="text-[11px] font-mono text-[#FF8244] font-semibold">
                              {filteredInmetFuturos.length} aviso{filteredInmetFuturos.length === 1 ? '' : 's'} futuro{filteredInmetFuturos.length === 1 ? '' : 's'}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                            {filteredInmetFuturos.map((av) => renderInmetCard(av, true))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}

                {(boletimMeta?.alertas_estruturados || marinhaDeltaAtivos.length > 0 || marinhaDeltaFuturos.length > 0 || inmetOstrasVigentesHoje.length > 0 || inmetAvisosFuturosOstras.length > 0) && (() => {
                  const baseEstrut = boletimMeta?.alertas_estruturados || [];
                  const jundiaCard = baseEstrut.find((a) => a.titulo.includes('Jundiá'));
                  const allDelta = [...marinhaDeltaAtivos, ...marinhaDeltaFuturos];
                  const marinhaCard = allDelta.length > 0
                    ? {
                        titulo: 'Marinha do Brasil (CHM)',
                        status: `AVISOS Nº ${allDelta.map((a) => a.numero).filter(Boolean).join(' e ')}`,
                        detalhe: `${Array.from(new Set(allDelta.map((a) => a.tipo))).join(' E ')} · ${allDelta[0]?.rajadas || marinhaAvisos?.rajadas || '--'} · ${allDelta.find((a) => (a.mar_ondas || '').includes('3,0'))?.mar_ondas || allDelta[0]?.mar_ondas || marinhaAvisos?.mar_ondas || '--'}`,
                        impacto: marinhaAvisos?.restricao || allDelta.map((a) => `${a.tipo} nº ${a.numero} (${a.inicio_br} → ${a.fim_br})`).join(' · '),
                      }
                    : baseEstrut.find((a) => a.titulo.includes('Marinha'));
                  const allOstrasInmet = [...inmetOstrasVigentesHoje, ...inmetAvisosFuturosOstras];
                  const inmetCard = allOstrasInmet.length > 0
                    ? {
                        titulo: 'Avisos Meteorológicos (INMET)',
                        status: inmetOstrasVigentesHoje.length > 0
                          ? `ALERTA ${String(inmetOstrasVigentesHoje[0].cor_nome || 'AMARELO').toUpperCase()} · HOJE (${inmetOstrasVigentesHoje.length})`
                          : `PROGRAMADOS P/ PRÓXIMOS DIAS (${inmetAvisosFuturosOstras.length})`,
                        detalhe: allOstrasInmet.map((a) => `nº ${a.id} (${a.descricao} · ${a.inicio_formatado || a.inicio})`).join(' · '),
                        impacto: allOstrasInmet[0]?.riscos?.[0] || 'Avisos oficiais do INMET para o polígono de Rio das Ostras.',
                      }
                    : baseEstrut.find((a) => a.titulo.includes('INMET'));
                  const cards = [jundiaCard, marinhaCard, inmetCard].filter(Boolean) as Array<{ titulo: string; status: string; detalhe: string; impacto: string }>;
                  return cards.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-2">
                      {cards.map((al) => (
                        <div
                          key={al.titulo}
                          className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-5 space-y-2"
                        >
                          <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#FF8244]">{al.status}</div>
                          <div className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                            {al.titulo}
                          </div>
                          <div className="text-xs font-medium text-[#FF8244]">{al.detalhe}</div>
                          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">{al.impacto}</p>
                        </div>
                      ))}
                    </div>
                  ) : null;
                })()}
              </section>
            )}

            {showSub('cemaden') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                      {cemadenRj?.redec || 'REDEC 1 - Baixadas Litorâneas'} · Atualizado: {boletimMeta?.cemaden_riscos?.atualizacao || '--'}
                    </div>
                    <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white mt-1">
                      Riscos Geo-Hidrológicos Oficiais (CEMADEN / MCTI & RJ)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                      Monitoramento integrado de deslizamentos de encostas e riscos hidrológicos no Estado do RJ e em Rio das Ostras
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {boletimMeta?.cemaden_riscos?.url_boletim_hoje && (
                      <a
                        href={boletimMeta.cemaden_riscos.url_boletim_hoje}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Boletim Nacional CEMADEN <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                      </a>
                    )}
                    {cemadenRj?.portal_url && (
                      <a
                        href={cemadenRj.portal_url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] transition-colors"
                      >
                        Painel CEMADEN-RJ <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
                      </a>
                    )}
                  </div>
                </div>

                {/* Sub-abas CEMADEN */}
                <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg w-fit">
                  {[
                    { id: 'sintese', label: 'Painel Estadual RJ & REDEC 1' },
                    { id: 'nacional', label: 'Boletim Nacional (Setores Locais)' },
                    { id: 'mapas', label: 'Mapas Nacionais & Estaduais' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setCemadenSubView(t.id as 'sintese' | 'nacional' | 'mapas')}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                        cemadenSubView === t.id
                          ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                          : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {cemadenSubView === 'sintese' && (
                  <div className="space-y-6">
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                      <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                            CEMADEN-RJ • Risco Hidrológico
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#14213D] dark:text-[#FF8244]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                            {cemadenRj?.risco_hidrologico?.nivel || 'ALTO'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                          {cemadenRj?.risco_hidrologico?.diagnostico}
                        </p>
                        <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80">
                          <strong className="text-[#14213D] dark:text-white">Foco Municipal:</strong> {cemadenRj?.risco_hidrologico?.foco_municipal}
                        </div>
                        {cemadenRj?.estatisticas_estaduais?.hidrologico && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                            Estado RJ ({cemadenRj.estatisticas_estaduais.hidrologico.total_municipios} municípios):{' '}
                            {Object.entries(cemadenRj.estatisticas_estaduais.hidrologico.contagens)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' · ')}
                          </div>
                        )}
                      </div>

                      <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
                        <div className="flex items-center justify-between">
                          <span className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                            CEMADEN-RJ • Risco Geológico
                          </span>
                          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-[#14213D] dark:text-[#FF8244]">
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244]" aria-hidden="true" />
                            {cemadenRj?.risco_geologico?.nivel || 'MODERADO'}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                          {cemadenRj?.risco_geologico?.diagnostico}
                        </p>
                        <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80">
                          <strong className="text-[#14213D] dark:text-white">Foco Municipal:</strong> {cemadenRj?.risco_geologico?.foco_municipal}
                        </div>
                        {cemadenRj?.estatisticas_estaduais?.geologico && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                            Estado RJ ({cemadenRj.estatisticas_estaduais.geologico.total_municipios} municípios):{' '}
                            {Object.entries(cemadenRj.estatisticas_estaduais.geologico.contagens)
                              .map(([k, v]) => `${k}: ${v}`)
                              .join(' · ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-[#E5E5E5] dark:border-[#233354]">
                      <div className="text-xs font-semibold text-[#14213D] dark:text-white mb-3">
                        REDEC 1 & Região dos Lagos — 11 Municípios Monitorados
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2.5 text-xs">
                        {REDEC_1_MUNICIPIOS.map((m) => (
                          <div
                            key={m.nome}
                            className={`p-2.5 rounded-lg border ${
                              m.destaque
                                ? 'border-[#FF8244] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] font-semibold'
                                : 'border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80'
                            }`}
                          >
                            {m.nome}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {cemadenSubView === 'nacional' && (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    {[
                      boletimMeta?.cemaden_riscos?.alerta_rj_hidrologico,
                      boletimMeta?.cemaden_riscos?.alerta_rj_geologico,
                    ].map(
                      (al) =>
                        al && (
                          <div
                            key={al.titulo}
                            className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3 text-xs"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono text-[#FF8244] font-semibold">{al.processo}</span>
                              <span className="font-mono font-semibold text-[#14213D] dark:text-white">{al.nivel}</span>
                            </div>
                            <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">{al.titulo}</h3>
                            <p className="text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">{al.descricao_oficial}</p>
                            <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] space-y-1">
                              <div className="font-semibold text-[#14213D] dark:text-white">Setores Monitorados em Rio das Ostras:</div>
                              <ul className="space-y-1 text-slate-600 dark:text-[#E5E5E5]/80">
                                {al.setores_rio_das_ostras.map((s) => (
                                  <li key={s}>• {s}</li>
                                ))}
                              </ul>
                            </div>
                            <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80">
                              <strong className="text-[#14213D] dark:text-white">Ação recomendada:</strong> {al.acoes_recomendadas}
                            </div>
                          </div>
                        )
                    )}
                  </div>
                )}

                {cemadenSubView === 'mapas' && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {[
                      { title: 'CEMADEN-RJ • Risco Hidrológico (SVG)', src: `${SITE_BASE}/${boletimMeta?.cemaden_riscos?.mapas?.painel_rj_hidro || 'img/cemaden/cemaden_rj_hidro.svg'}` },
                      { title: 'CEMADEN-RJ • Risco Geológico (SVG)', src: `${SITE_BASE}/${boletimMeta?.cemaden_riscos?.mapas?.painel_rj_geo || 'img/cemaden/cemaden_rj_geo.svg'}` },
                      { title: 'CEMADEN Nacional • Risco Hidrológico', src: `${SITE_BASE}/${boletimMeta?.cemaden_riscos?.mapas?.hidrologico || 'img/cemaden/cemaden_risco_hidrologico.png'}` },
                      { title: 'CEMADEN Nacional • Risco Geológico', src: `${SITE_BASE}/${boletimMeta?.cemaden_riscos?.mapas?.geologico || 'img/cemaden/cemaden_risco_geologico.png'}` },
                    ].map((mp) => (
                      <div
                        key={mp.title}
                        className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                      >
                        <div className="text-xs font-semibold text-[#14213D] dark:text-white">{mp.title}</div>
                        <div className="rounded-lg overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-white p-2">
                          <img src={mp.src} alt={mp.title} referrerPolicy="no-referrer" className="w-full h-56 object-contain" />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* ================= ABA 5.5: ÍNDICES DE CALOR (COR-RIO + CLIMA SAÚDE MS + SES-RJ) ================= */}
        {activeTab === 'calor' && (
          <div className="min-w-0 space-y-8">
            <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-8 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                <div className="min-w-0">
                  <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                    <Flame className="w-6 h-6 text-[#FF8244]" />
                    Índices de Calor &amp; Protocolo COR — Rio das Ostras
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                    Cálculo em tempo real (Estações Locais 20s + Rothfusz/NOAA), Níveis COR-Rio (NC1–NC5) e Excesso de Calor (EHF) · {pageFreshness.text}
                  </p>
                  <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                    <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                    o Índice de Calor atual é de <strong>{liveHeat?.agora?.ic_rede_c != null ? `${liveHeat.agora.ic_rede_c.toFixed(1)}°C` : '—'}</strong> ({liveHeat?.agora?.faixa_instantanea?.faixa || 'em monitoramento'}; sensação de <strong>{currentSensacaoVal != null ? `${Number(currentSensacaoVal).toFixed(1)}°C` : '—'}</strong>; protocolo diário COR-Rio: <strong>{liveHeat?.agora?.cor_nivel || 'NC1'}</strong>). Hidrate-se e proteja-se do sol nos horários de pico.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {liveHeat && (
                    <div ref={heatExportMenuRef} className="relative">
                      <button
                        type="button"
                        onClick={() => setHeatExportMenuOpen((v) => !v)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                          heatExportMenuOpen
                            ? 'bg-[#FF8244] text-[#000000] border-[#FF8244]'
                            : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                        }`}
                      >
                        <Camera className={`w-3.5 h-3.5 ${heatExportMenuOpen ? 'text-[#000000]' : 'text-[#FF8244]'}`} />
                        <span>Salvar Instagram</span>
                        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${heatExportMenuOpen ? 'rotate-180' : ''}`} />
                      </button>

                      {heatExportMenuOpen && (
                        <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-30 w-80 max-w-[90vw] rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-3 space-y-2.5">
                          <div className="pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                            <div className="text-xs font-bold text-[#14213D] dark:text-white">
                              Exportar Índices de Calor em Ultra HD
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                              PNG sem perda · 2160px (@tempoemriodasostras)
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="text-slate-500 dark:text-[#E5E5E5]/70">Fundo da imagem:</span>
                            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                              {(
                                [
                                  { id: 'auto', label: 'Site' },
                                  { id: 'dark', label: 'Escuro' },
                                  { id: 'light', label: 'Claro' },
                                ] as const
                              ).map((t) => (
                                <button
                                  key={t.id}
                                  type="button"
                                  onClick={() => setHeatExportTheme(t.id)}
                                  className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                                    heatExportTheme === t.id
                                      ? 'bg-[#FF8244] text-[#000000]'
                                      : 'text-slate-600 dark:text-[#E5E5E5]/75'
                                  }`}
                                >
                                  {t.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          {(() => {
                            const runHeatExport = async (fmt: InstagramFormat) => {
                              setHeatExportingFmt(fmt);
                              setHeatExportDone(null);
                              try {
                                const useDark =
                                  heatExportTheme === 'auto' ? isDark : heatExportTheme === 'dark';
                                await exportHeatIndicesToInstagramPng({
                                  heat: liveHeat,
                                  format: fmt,
                                  darkTheme: useDark,
                                  siteBase: SITE_BASE,
                                });
                                setHeatExportDone(
                                  fmt === 'story'
                                    ? 'Stories 9:16 salvo em Ultra HD!'
                                    : 'Post 4:5 salvo em 3240×4050!'
                                );
                                window.setTimeout(() => setHeatExportDone(null), 3500);
                              } catch (err) {
                                console.error('Erro ao exportar índices de calor:', err);
                              } finally {
                                setHeatExportingFmt(null);
                              }
                            };
                            return (
                              <div className="space-y-1.5 pt-0.5">
                                <button
                                  type="button"
                                  disabled={heatExportingFmt !== null}
                                  onClick={() => runHeatExport('story')}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Smartphone className="w-4 h-4 text-[#FF8244] shrink-0" />
                                    <div>
                                      <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                        {heatExportingFmt === 'story' ? 'Gerando Stories...' : 'Stories Instagram (9:16)'}
                                      </div>
                                      <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                        Até 3240 × 5760 px · Ultra HD PNG
                                      </div>
                                    </div>
                                  </div>
                                  <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                </button>

                                <button
                                  type="button"
                                  disabled={heatExportingFmt !== null}
                                  onClick={() => runHeatExport('post')}
                                  className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                >
                                  <div className="flex items-center gap-2.5 min-w-0">
                                    <Square className="w-4 h-4 text-[#FF8244] shrink-0" />
                                    <div>
                                      <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                        {heatExportingFmt === 'post' ? 'Gerando Post...' : 'Post Feed Instagram (4:5)'}
                                      </div>
                                      <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                        3240 × 4050 px · Ultra HD PNG
                                      </div>
                                    </div>
                                  </div>
                                  <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                </button>
                              </div>
                            );
                          })()}

                          {heatExportDone && (
                            <div className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5 pt-1">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>{heatExportDone}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <a
                    href="https://cor.rio/niveis-de-calor/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] font-semibold text-[#14213D] dark:text-[#FF8244] hover:border-[#FF8244]"
                  >
                    COR-Rio NC1–NC5 <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={
                      liveHeat?.clima_saude_ms?.url_rj_ehf ||
                      `https://clima.saude.gov.br/rj?data=${getBrtDateTimeLocalBounds().todayDate}&modo=ehf`
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] font-semibold text-[#14213D] dark:text-[#FF8244] hover:border-[#FF8244]"
                  >
                    Painel RJ EHF (MS) <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href={
                      liveHeat?.clima_saude_ms?.url_ehf ||
                      `https://clima.saude.gov.br/RJ/rio-das-ostras?data=${getBrtDateTimeLocalBounds().todayDate}&modo=ehf`
                    }
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] font-semibold text-[#14213D] dark:text-[#FF8244] hover:border-[#FF8244]"
                  >
                    Rio das Ostras (MS) <ExternalLink className="w-3 h-3" />
                  </a>
                  <a
                    href="https://cisshiny.saude.rj.gov.br/excesso_calor/"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] font-semibold text-[#14213D] dark:text-[#FF8244] hover:border-[#FF8244]"
                  >
                    SES-RJ (CIS) <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {showSub('agora') && liveHeat && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    <div
                      className="min-w-0 lg:col-span-5 rounded-xl p-4 sm:p-5 border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] flex flex-col justify-between gap-3"
                      style={{ borderLeftWidth: '5px', borderLeftColor: liveHeat.agora.cor_hex }}
                    >
                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/70">
                            Protocolo Oficial COR-Rio (Hoje)
                          </span>
                          <span
                            className="px-2.5 py-0.5 rounded-full font-mono text-xs font-bold text-white"
                            style={{ backgroundColor: liveHeat.agora.cor_hex }}
                          >
                            {liveHeat.agora.cor_nivel}
                          </span>
                        </div>
                        <h2 className="font-display text-xl font-bold text-[#14213D] dark:text-white">
                          {liveHeat.agora.cor_nome}
                        </h2>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                          <strong className="text-[#14213D] dark:text-white">Critério:</strong> {liveHeat.agora.cor_criterio}
                        </p>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                          <strong className="text-[#14213D] dark:text-white">Ação COR:</strong> {liveHeat.agora.cor_acao}
                        </p>
                      </div>
                      <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex flex-wrap gap-3 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                        <span>
                          Pico hoje: <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.ic_pico_hoje_c ?? '--'}°C</strong> ({liveHeat.agora.hora_pico_hoje})
                        </span>
                        <span>·</span>
                        <span>
                          Horas ≥36°C: <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.horas_ge_36_hoje}h</strong>
                        </span>
                        <span>·</span>
                        <span>
                          Sequência ≥36°C: <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.dias_consecutivos_36}d</strong>
                        </span>
                      </div>
                    </div>

                    <div className="min-w-0 lg:col-span-7 grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="min-w-0 p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                        <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                          Índice de Calor Agora
                        </div>
                        <div className="text-3xl font-mono font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                          {liveHeat.agora.ic_rede_c !== null ? `${liveHeat.agora.ic_rede_c.toFixed(1)}°C` : '--'}
                        </div>
                        <div
                          className="text-[11px] font-semibold mt-1"
                          style={{ color: liveHeat.agora.faixa_instantanea.cor }}
                        >
                          {liveHeat.agora.faixa_instantanea.faixa}
                        </div>
                        {liveHeat.agora.maior_pico_hoje && (
                          <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/75 mt-2 pt-1.5 border-t border-[#E5E5E5]/70 dark:border-[#233354]">
                            Pico hoje:{' '}
                            <strong style={{ color: liveHeat.agora.maior_pico_hoje.cor_hex }}>
                              {liveHeat.agora.maior_pico_hoje.ic_max_c.toFixed(1)}°C
                            </strong>{' '}
                            ({liveHeat.agora.maior_pico_hoje.hora})
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                        <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                          Média Rede Municipal
                        </div>
                        <div className="space-y-1.5 text-[10.5px] font-mono">
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                            <span className="text-slate-500 dark:text-[#E5E5E5]/70">Temperatura:</span>
                            <strong className="text-[#14213D] dark:text-white tabular-nums">
                              {liveHeat.agora.temp_rede_c !== null && liveHeat.agora.temp_rede_c !== undefined
                                ? `${Number(liveHeat.agora.temp_rede_c).toFixed(1)}°C`
                                : '--'}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                            <span className="text-slate-500 dark:text-[#E5E5E5]/70">Umidade:</span>
                            <strong className="text-[#14213D] dark:text-white tabular-nums">
                              {liveHeat.agora.ur_rede_pct ?? '--'}%
                            </strong>
                          </div>
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                            <span className="text-slate-500 dark:text-[#E5E5E5]/70">Sensação:</span>
                            <strong className="text-[#FF8244] tabular-nums">
                              {liveHeat.agora.sensacao_rede_c !== null && liveHeat.agora.sensacao_rede_c !== undefined
                                ? `${Number(liveHeat.agora.sensacao_rede_c).toFixed(1)}°C`
                                : '--'}
                            </strong>
                          </div>
                          <div className="flex items-center justify-between gap-2 pt-1 border-t border-[#E5E5E5]/70 dark:border-[#233354] whitespace-nowrap">
                            <span className="font-semibold text-slate-600 dark:text-[#E5E5E5]/85">Índice de Calor:</span>
                            <strong className="tabular-nums" style={{ color: liveHeat.agora.faixa_instantanea.cor }}>
                              {liveHeat.agora.ic_rede_c !== null ? `${liveHeat.agora.ic_rede_c.toFixed(1)}°C` : '--'}
                            </strong>
                          </div>
                        </div>
                      </div>

                      <div className="min-w-0 p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between gap-2">
                        <div>
                          <div className="flex items-center justify-between gap-1 text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                            <span>EHF Oficial (Clima Saúde MS)</span>
                            <a
                              href={
                                liveHeat.clima_saude_ms?.url_rj_ehf ||
                                `https://clima.saude.gov.br/rj?data=${getBrtDateTimeLocalBounds().todayDate}&modo=ehf`
                              }
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#FF8244] hover:underline inline-flex items-center gap-0.5 shrink-0"
                            >
                              RJ <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          </div>
                          <div className="text-2xl font-mono font-bold text-[#14213D] dark:text-white mt-1 tabular-nums">
                            {(liveHeat.clima_saude_ms?.hoje_obs?.ehf ?? liveHeat.clima_saude_ms?.profile?.ehf) !== undefined
                              ? Number(liveHeat.clima_saude_ms?.hoje_obs?.ehf ?? liveHeat.clima_saude_ms?.profile?.ehf).toFixed(2)
                              : '--'}
                          </div>
                          <div className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 mt-1">
                            {liveHeat.clima_saude_ms?.hoje_obs?.classification ||
                              liveHeat.clima_saude_ms?.profile?.classification ||
                              'Sem excesso'}{' '}
                            · Risco {liveHeat.clima_saude_ms?.risco?.risco_classe || 'Normal'}
                          </div>
                        </div>
                        <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 pt-1.5 border-t border-[#E5E5E5]/70 dark:border-[#233354]">
                          {liveHeat.clima_saude_ms?.panorama_rj?.total_municipios
                            ? `${liveHeat.clima_saude_ms.panorama_rj.contagem_classes?.Normal ?? 0}/${liveHeat.clima_saude_ms.panorama_rj.total_municipios} mun. RJ Normais`
                            : 'Sensação: ' +
                              (liveHeat.agora.sensacao_rede_c !== null && liveHeat.agora.sensacao_rede_c !== undefined
                                ? `${Number(liveHeat.agora.sensacao_rede_c).toFixed(1)}°C`
                                : '--')}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Mapa + Estações de Rio das Ostras em Tempo Real (atualização a cada 20s) */}
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-display font-semibold text-[#14213D] dark:text-white">
                        Índice de Calor por Estação — Temperatura, Umidade e IC (Tempo Real · 20s)
                      </h3>
                      <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                        Open-Meteo Atual: {liveHeat.agora.ic_openmeteo_c !== null && liveHeat.agora.ic_openmeteo_c !== undefined ? `${liveHeat.agora.ic_openmeteo_c.toFixed(1)}°C` : '--'}
                      </span>
                    </div>

                    {liveHeat.agora.maior_pico_hoje && (
                      <div
                        className="rounded-xl p-4 sm:px-5 sm:py-4 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        style={{ borderLeftWidth: '5px', borderLeftColor: liveHeat.agora.maior_pico_hoje.cor_hex }}
                      >
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold uppercase text-white"
                              style={{ backgroundColor: liveHeat.agora.maior_pico_hoje.cor_hex }}
                            >
                              Maior Pico do Dia (Tempo Real)
                            </span>
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                              ● Atualização 20s · Zera às 00h
                            </span>
                          </div>
                          <div className="text-sm sm:text-base font-display font-bold text-[#14213D] dark:text-white truncate">
                            {liveHeat.agora.maior_pico_hoje.nome}{' '}
                            <span className="text-xs font-mono font-normal text-slate-500 dark:text-[#E5E5E5]/65">
                              ({liveHeat.agora.maior_pico_hoje.codigo})
                            </span>
                          </div>
                          <div className="text-xs font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                            Registrado às <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.maior_pico_hoje.hora}</strong>
                            {liveHeat.agora.maior_pico_hoje.temp_c !== null && (
                              <> · Temp no pico: <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.maior_pico_hoje.temp_c.toFixed(1)}°C</strong></>
                            )}
                            {liveHeat.agora.maior_pico_hoje.ur_pct !== null && (
                              <> · Umidade: <strong className="text-[#14213D] dark:text-white">{liveHeat.agora.maior_pico_hoje.ur_pct}%</strong></>
                            )}
                          </div>
                        </div>

                        <div className="sm:text-right shrink-0 flex sm:flex-col items-baseline sm:items-end justify-between gap-2">
                          <div
                            className="text-3xl sm:text-4xl font-mono font-extrabold tabular-nums leading-none"
                            style={{ color: liveHeat.agora.maior_pico_hoje.cor_hex }}
                          >
                            {liveHeat.agora.maior_pico_hoje.ic_max_c.toFixed(1)}°C
                          </div>
                          <span
                            className="text-[11px] font-semibold"
                            style={{ color: liveHeat.agora.maior_pico_hoje.cor_hex }}
                          >
                            {liveHeat.agora.maior_pico_hoje.faixa}
                          </span>
                        </div>
                      </div>
                    )}

                    <HeatStationsMap stations={liveHeat.agora.estacoes_tempo_real} isDark={isDark} />

                    {liveHeat.agora.estacoes_tempo_real.length > 0 ? (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                        {liveHeat.agora.estacoes_tempo_real.map((st) => (
                          <div
                            key={st.codigo}
                            className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-2xs space-y-2.5"
                          >
                            <div className="space-y-1.5">
                              <h4
                                className="font-display text-sm font-bold text-[#14213D] dark:text-white text-center truncate"
                                title={`${st.nome} (${st.codigo})`}
                              >
                                {st.nome}
                              </h4>
                              <div
                                className="w-full py-1 px-2.5 rounded-lg text-[11px] font-bold text-white text-center tracking-wide shadow-2xs"
                                style={{ backgroundColor: st.cor_hex }}
                              >
                                {st.faixa}
                              </div>
                            </div>

                            <div className="rounded-lg bg-white dark:bg-[#0D1526] border border-[#E5E5E5] dark:border-[#233354] px-3.5 py-2.5 space-y-1.5 text-xs font-mono">
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/70">Temperatura:</span>
                                <span className="font-semibold text-[#14213D] dark:text-white tabular-nums">
                                  {st.temp_c.toFixed(1)}°C
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/70">Umidade:</span>
                                <span className="font-semibold text-[#14213D] dark:text-white tabular-nums">
                                  {st.ur_pct}%
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/70">Sensação Térmica:</span>
                                <span className="font-semibold text-[#FF8244] tabular-nums">
                                  {st.sensacao_c !== null && st.sensacao_c !== undefined
                                    ? `${st.sensacao_c.toFixed(1)}°C`
                                    : '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3 pt-1 border-t border-[#E5E5E5]/70 dark:border-[#233354]">
                                <span className="font-semibold text-slate-600 dark:text-[#E5E5E5]/85">Índice de Calor:</span>
                                <span className="font-bold text-sm tabular-nums" style={{ color: st.cor_hex }}>
                                  {st.ic_c !== null ? `${st.ic_c.toFixed(1)}°C` : '--'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-dashed border-[#E5E5E5] dark:border-[#233354] text-[11px]">
                                <span className="text-slate-500 dark:text-[#E5E5E5]/70">Maior pico hoje:</span>
                                <span className="font-bold tabular-nums" style={{ color: st.cor_pico_hoje || st.cor_hex }}>
                                  {st.ic_max_hoje !== null && st.ic_max_hoje !== undefined
                                    ? `${st.ic_max_hoje.toFixed(1)}°C`
                                    : st.ic_c !== null
                                      ? `${st.ic_c.toFixed(1)}°C`
                                      : '--'}
                                  {st.hora_ic_max_hoje && st.hora_ic_max_hoje !== '--' ? ` (${st.hora_ic_max_hoje})` : ''}
                                </span>
                              </div>
                              {st.temp_max_hoje !== null && st.temp_max_hoje !== undefined && (
                                <div className="flex items-center justify-between gap-3 text-[11px]">
                                  <span className="text-slate-500 dark:text-[#E5E5E5]/70">Temp. máx. hoje:</span>
                                  <span className="font-semibold text-[#14213D] dark:text-white tabular-nums">
                                    {st.temp_max_hoje.toFixed(1)}°C
                                    {st.hora_temp_max_hoje && st.hora_temp_max_hoje !== '--' ? ` (${st.hora_temp_max_hoje})` : ''}
                                  </span>
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 dark:text-[#E5E5E5]/55 px-0.5">
                              <span>{st.codigo}</span>
                              <span>
                                {st.ultima_leitura && st.ultima_leitura.length >= 16
                                  ? st.ultima_leitura.slice(11, 16)
                                  : st.ultima_leitura || '--'}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                        Aguardando leituras termohigrométricas instantâneas das estações locais.
                      </p>
                    )}
                  </div>
                </div>
              )}

              {showSub('previsao') && liveHeat && (
                <div className="space-y-3 pt-4 border-t border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                      Projeção Diária 8 Dias — Índice de Calor &amp; Nível COR-Rio (NC1 a NC5)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                      Calculado hora a hora (NOAA Rothfusz) combinando temperatura do ar, umidade relativa e persistência em dias consecutivos conforme padrão oficial COR.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {liveHeat.previsao_8dias_calor.map((d) => (
                      <div
                        key={d.data_iso}
                        className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                        style={{ borderLeftWidth: '4px', borderLeftColor: d.cor_hex }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-[#14213D] dark:text-white">
                            {d.data_br.slice(0, 5)}
                          </span>
                          <span
                            className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold text-white"
                            style={{ backgroundColor: d.cor_hex }}
                          >
                            {d.cor_nivel}
                          </span>
                        </div>
                        <div className="text-2xl font-mono font-bold text-[#14213D] dark:text-white tabular-nums">
                          {d.ic_max_c !== null ? `${d.ic_max_c.toFixed(1)}°C` : '--'}
                        </div>
                        <div className="text-[11px] font-medium" style={{ color: d.faixa_pico_cor }}>
                          {d.faixa_pico}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/75 space-y-0.5 pt-1 border-t border-[#E5E5E5] dark:border-[#233354]">
                          <div>Temp: {d.t_min_c}° a {d.t_max_c}°C</div>
                          <div>Pico IC: {d.hora_pico_ic} · {d.horas_ge_36}h ≥ 36°C</div>
                          {d.ehf_local !== undefined && (
                            <div>EHF local: {d.ehf_local.toFixed(2)}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {showSub('oficiais') && liveHeat && (
                <div className="space-y-4 pt-4 border-t border-[#E5E5E5] dark:border-[#233354]">
                  <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                    Monitoramento Oficial de Excesso de Calor (EHF — Clima e Saúde MS &amp; SES-RJ)
                  </h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                          Painel Nacional Clima e Saúde (MS · IBGE 3304524)
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          {liveHeat.clima_saude_ms?.profile?.dataDate || '--'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">EHF Oficial</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.clima_saude_ms?.profile?.ehf ?? '--'} ({liveHeat.clima_saude_ms?.profile?.classification || '--'})
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">IMEC / Risco MS</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.clima_saude_ms?.risco?.risco_combinado !== undefined
                              ? `${Number(liveHeat.clima_saude_ms.risco.risco_combinado).toFixed(2)} (${liveHeat.clima_saude_ms.risco.risco_classe})`
                              : '--'}
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">T95 Climatológica</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.clima_saude_ms?.profile?.tmean_p95 !== undefined
                              ? `${Number(liveHeat.clima_saude_ms.profile.tmean_p95).toFixed(2)}°C`
                              : '28.79°C'}
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">Limiar EHF99 / P75 Máx</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.clima_saude_ms?.profile?.ehf99 !== undefined
                              ? `${Number(liveHeat.clima_saude_ms.profile.ehf99).toFixed(2)} / ${Number(liveHeat.clima_saude_ms.profile.tmax_pico_p75 ?? 31.05).toFixed(1)}°C`
                              : '9.34 / 31.1°C'}
                          </strong>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75">
                        Vulnerabilidade socioambiental MS (GeoSES): {liveHeat.clima_saude_ms?.risco?.vulnerabilidade !== undefined ? Number(liveHeat.clima_saude_ms.risco.vulnerabilidade).toFixed(3) : '0.405'}.
                      </p>
                    </div>

                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-[#14213D] dark:text-white">
                          Cálculo Local SES-RJ (Estações Rio das Ostras)
                        </span>
                        <span className="text-[10px] font-mono text-slate-400">
                          Base {liveHeat.ses_rj_ehf_local.dias_observados_base}d locais
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-xs font-mono">
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">Média 30d Estações</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.ses_rj_ehf_local.t30d_estacoes_media_c ?? '--'}°C
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">Média 3 Dias (T_i..i+2)</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.ses_rj_ehf_local.hoje?.t3d_media_c ?? '--'}°C (Tmáx {liveHeat.ses_rj_ehf_local.hoje?.tmax_3d_media_c ?? '--'}°C)
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">EHI sig / EHI accl</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.ses_rj_ehf_local.hoje?.ehi_sig ?? '--'} / {liveHeat.ses_rj_ehf_local.hoje?.ehi_accl ?? '--'}
                          </strong>
                        </div>
                        <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                          <span className="text-[10px] text-slate-400 block">Status SES-RJ (&gt;35°C)</span>
                          <strong className="text-[#14213D] dark:text-white">
                            {liveHeat.ses_rj_ehf_local.hoje?.ses_rj_alerta || '--'}
                          </strong>
                        </div>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75">
                        Fórmula SES-RJ: EHF = EHI_sig × max(1, EHI_accl), com alerta estadual se Tmáx média de 3 dias &gt; 35°C e EHF Severo/Extremo.
                      </p>
                    </div>
                  </div>

                  {/* Panorama Estadual RJ (clima.saude.gov.br/rj?modo=ehf — 92 municípios) */}
                  {liveHeat.clima_saude_ms?.panorama_rj && (
                    <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#E5E5E5] dark:border-[#233354]">
                        <div>
                          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                            Painel Estadual Clima e Saúde (Ministério da Saúde / Fiocruz) · {liveHeat.clima_saude_ms.panorama_rj.data_ref}
                          </div>
                          <h3 className="font-display text-sm sm:text-base font-semibold text-[#14213D] dark:text-white mt-0.5">
                            Excesso de Calor (EHF) nos {liveHeat.clima_saude_ms.panorama_rj.total_municipios} Municípios do Rio de Janeiro
                          </h3>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                          <span className="px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 font-semibold">
                            Normais: {liveHeat.clima_saude_ms.panorama_rj.contagem_classes?.Normal ?? 0}/{liveHeat.clima_saude_ms.panorama_rj.total_municipios}
                          </span>
                          {(liveHeat.clima_saude_ms.panorama_rj.qtd_alerta_ou_onda ?? 0) > 0 && (
                            <span className="px-2.5 py-1 rounded-full bg-[#FF8244]/15 text-[#9A3412] dark:text-[#FFAD85] border border-[#FF8244]/40 font-semibold">
                              Em alerta/onda: {liveHeat.clima_saude_ms.panorama_rj.qtd_alerta_ou_onda}
                            </span>
                          )}
                          <a
                            href={
                              liveHeat.clima_saude_ms.url_rj_ehf ||
                              `https://clima.saude.gov.br/rj?data=${getBrtDateTimeLocalBounds().todayDate}&modo=ehf`
                            }
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-semibold text-[#14213D] dark:text-white transition-colors"
                          >
                            Mapa RJ EHF <ExternalLink className="w-3 h-3 text-[#FF8244]" />
                          </a>
                        </div>
                      </div>

                      {Array.isArray(liveHeat.clima_saude_ms.panorama_rj.municipios_regiao) &&
                        liveHeat.clima_saude_ms.panorama_rj.municipios_regiao.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                            {liveHeat.clima_saude_ms.panorama_rj.municipios_regiao.map((mun) => {
                              const isOstras = mun.cd_mun === '3304524';
                              const isNormal = mun.classification?.toLowerCase() === 'normal';
                              return (
                                <a
                                  key={mun.cd_mun}
                                  href={mun.url || liveHeat.clima_saude_ms?.url_rj_ehf}
                                  target="_blank"
                                  rel="noreferrer"
                                  className={`p-3 rounded-xl border bg-white dark:bg-[#14213D] hover:border-[#FF8244] transition-colors space-y-1.5 block ${
                                    isOstras
                                      ? 'border-[#FF8244] ring-1 ring-[#FF8244]/30'
                                      : 'border-[#E5E5E5] dark:border-[#233354]'
                                  }`}
                                >
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="font-display text-xs font-bold text-[#14213D] dark:text-white truncate">
                                      {mun.nome}
                                    </span>
                                    <ExternalLink className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                  </div>
                                  <div className="flex items-baseline justify-between gap-1 font-mono">
                                    <span className="text-base font-bold text-[#14213D] dark:text-white tabular-nums">
                                      EHF {Number(mun.ehf ?? 0).toFixed(1)}
                                    </span>
                                    <span
                                      className={`text-[10px] font-bold uppercase ${
                                        isNormal
                                          ? 'text-emerald-600 dark:text-emerald-400'
                                          : 'text-[#FF8244]'
                                      }`}
                                    >
                                      {mun.classification}
                                    </span>
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                    Tmáx {mun.tmax !== null && mun.tmax !== undefined ? `${Number(mun.tmax).toFixed(1)}°C` : '--'}
                                    {mun.tmax_pico_p75 !== null && mun.tmax_pico_p75 !== undefined
                                      ? ` · P75 ${Number(mun.tmax_pico_p75).toFixed(1)}°`
                                      : ''}
                                  </div>
                                </a>
                              );
                            })}
                          </div>
                        )}
                    </div>
                  )}
                </div>
              )}

              {showSub('protocolo') && (() => {
                const parsedSimT = Number(simTempC.replace(',', '.'));
                const parsedSimR = Number(simRhPct.replace(',', '.'));
                const simBreakdown =
                  Number.isFinite(parsedSimT) && Number.isFinite(parsedSimR)
                    ? computeHeatIndexBreakdown(parsedSimT, parsedSimR)
                    : null;
                const simWpcBand = classifyInstantHeatBand(simBreakdown?.officialWpcC);
                const simPureBand = classifyInstantHeatBand(simBreakdown?.pureRothfuszC);
                return (
                  <div className="space-y-6 pt-4 border-t border-[#E5E5E5] dark:border-[#233354]">
                    {/* Equação Padrão NWS / Rothfusz + Integração com Calculadora NOAA WPC + Simulador ao Vivo */}
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                      <div className="lg:col-span-7 p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="font-display text-base sm:text-lg font-semibold text-[#14213D] dark:text-white">
                            Equação Oficial do Índice de Calor (NWS / Rothfusz + NOAA WPC)
                          </h2>
                          <a
                            href="https://www.wpc.ncep.noaa.gov/html/heatindex.shtml"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-mono text-[#FF8244] hover:underline"
                          >
                            Calculadora NOAA <ExternalLink className="w-3 h-3" />
                          </a>
                        </div>

                        <div className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] font-mono text-xs sm:text-sm text-[#14213D] dark:text-white overflow-x-auto">
                          IC = c₁ + c₂T + c₃R + c₄TR + c₅T² + c₆R² + c₇T²R + c₈TR² + c₉T²R²
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/85">
                          <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                            1. Entrada: <strong>T(°F) = T(°C) × 1,8 + 32</strong> · R em %
                          </div>
                          <div className="px-2.5 py-1.5 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                            2. Saída: <strong>IC(°C) = (IC(°F) − 32) / 1,8</strong>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-mono">
                          {ROTHFUSZ_COEFFICIENTS.map((c) => (
                            <div
                              key={c.id}
                              className="px-2 py-1 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-slate-700 dark:text-[#E5E5E5]/90 flex items-center justify-between gap-1"
                            >
                              <span className="font-bold text-[#FF8244]">{c.id}</span>
                              <span className="tabular-nums">{c.display}</span>
                            </div>
                          ))}
                        </div>

                        <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75 leading-relaxed">
                          O cálculo do portal aplica exatamente os 9 coeficientes da equação de Rothfusz combinados às regras oficiais da calculadora do National Weather Service (NOAA WPC): quando o índice preliminar de Steadman supera <strong>79°F (~26,1°C)</strong>, entra a regressão polinomial completa com os ajustes oficiais para umidade extrema (&gt; 85% entre 80–87°F ou ≤ 13% entre 80–112°F).
                        </p>
                      </div>

                      <div className="lg:col-span-5 p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                        <div>
                          <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                            Calculadora ao Vivo (Rothfusz &amp; NOAA)
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/75">
                            Confira qualquer temperatura e umidade ou carregue uma estação agora.
                          </p>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <label className="block text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                            <span>Temperatura (°C)</span>
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              max="55"
                              value={simTempC}
                              onChange={(e) => setSimTempC(e.target.value)}
                              className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] font-mono text-sm font-bold text-[#14213D] dark:text-white focus:outline-none focus:border-[#FF8244]"
                            />
                          </label>
                          <label className="block text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                            <span>Umidade Relativa (%)</span>
                            <input
                              type="number"
                              step="1"
                              min="0"
                              max="100"
                              value={simRhPct}
                              onChange={(e) => setSimRhPct(e.target.value)}
                              className="mt-1 w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] font-mono text-sm font-bold text-[#14213D] dark:text-white focus:outline-none focus:border-[#FF8244]"
                            />
                          </label>
                        </div>

                        {(liveHeat?.agora?.estacoes_tempo_real || []).length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {liveHeat!.agora.estacoes_tempo_real.map((st) => (
                              <button
                                key={`sim-${st.codigo}`}
                                type="button"
                                onClick={() => {
                                  setSimTempC(st.temp_c.toFixed(1));
                                  setSimRhPct(String(st.ur_pct));
                                }}
                                className="px-2 py-1 rounded-md text-[10px] font-mono bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:border-[#FF8244] cursor-pointer"
                              >
                                {st.codigo}: {st.temp_c.toFixed(1)}° / {st.ur_pct}%
                              </button>
                            ))}
                          </div>
                        )}

                        {simBreakdown && (
                          <div className="space-y-2 pt-1">
                            <div className="grid grid-cols-2 gap-2">
                              <div
                                className="p-2.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]"
                                style={{ borderLeftWidth: '4px', borderLeftColor: simWpcBand.cor }}
                              >
                                <div className="text-[9.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                                  NOAA WPC (Portal)
                                </div>
                                <div className="text-xl font-mono font-bold text-[#14213D] dark:text-white tabular-nums">
                                  {simBreakdown.officialWpcC.toFixed(1)}°C
                                </div>
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/75">
                                  {simBreakdown.officialWpcF.toFixed(1)}°F · <span style={{ color: simWpcBand.cor }}>{simWpcBand.faixa.split(' (')[0]}</span>
                                </div>
                              </div>

                              <div
                                className="p-2.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]"
                                style={{ borderLeftWidth: '4px', borderLeftColor: simPureBand.cor }}
                              >
                                <div className="text-[9.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70">
                                  Equação c₁..c₉ Direta
                                </div>
                                <div className="text-xl font-mono font-bold text-[#14213D] dark:text-white tabular-nums">
                                  {simBreakdown.pureRothfuszC.toFixed(1)}°C
                                </div>
                                <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/75">
                                  {simBreakdown.pureRothfuszF.toFixed(1)}°F · T = {simBreakdown.tempF.toFixed(1)}°F
                                </div>
                              </div>
                            </div>
                            <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/75 leading-snug">
                              {simBreakdown.adjustmentNote}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="space-y-3">
                      <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                        Tabela Oficial do Protocolo COR-Rio (NC1 a NC5)
                      </h2>
                  <div className="space-y-2">
                    {(liveHeat?.cor_niveis_referencia || [1, 2, 3, 4, 5].map((k) => COR_HEAT_LEVELS[k])).map((lvl) => (
                      <div
                        key={lvl.nivel}
                        className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                        style={{ borderLeftWidth: '4px', borderLeftColor: lvl.cor_hex }}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span
                              className="px-2 py-0.5 rounded font-mono text-xs font-bold text-white"
                              style={{ backgroundColor: lvl.cor_hex }}
                            >
                              {lvl.nivel}
                            </span>
                            <strong className="text-sm text-[#14213D] dark:text-white">{lvl.nome}</strong>
                          </div>
                          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85">
                            <strong>Critério:</strong> {lvl.criterio}
                          </p>
                          <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                            <strong>Ações:</strong> {lvl.acao}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                  </div>
                  </div>
                );
              })()}
            </section>
          </div>
        )}

        {/* ================= ABA 5.6: ROSA DOS VENTOS (TEMPO REAL + ATUALIZAÇÃO DIÁRIA + PREVISÃO) ================= */}
        {activeTab === 'vento' && (() => {
          const periodLabels: Record<WindRosePeriodKey, string> = {
            hoje: 'Hoje (Ao Vivo · 5 min)',
            '7d': 'Últimos 7 Dias',
            '30d': 'Últimos 30 Dias',
            mes_atual: liveWindRose?.mes_referencia || 'Mês Atual',
            historico: `Série (${liveWindRose?.total_dias_serie || '--'} dias)`,
          };
          const selectedStationObj =
            windRoseStation === 'REDE'
              ? null
              : (liveWindRose?.estacoes || []).find((s) => s.codigo === windRoseStation) || null;
          const activeDist =
            (selectedStationObj ? selectedStationObj.periodos?.[windRosePeriod] : liveWindRose?.rede?.periodos?.[windRosePeriod]) ||
            liveWindRose?.rede?.periodos?.hoje;
          const activeLabel = selectedStationObj ? selectedStationObj.nome : 'Rede Municipal (5 Estações)';
          const activePeriodLabel = periodLabels[windRosePeriod];
          const topSectors = (activeDist?.setores || [])
            .filter((s) => s.total_count > 0)
            .slice()
            .sort((a, b) => b.pct - a.pct || b.vel_media_kmh - a.vel_media_kmh)
            .slice(0, 5);
          const windPlancon = classifyWindPlancon(activeDist?.vel_media_kmh, activeDist?.rajada_max_kmh);
          const windPlanconColor =
            windPlancon.tone === 'muito_alto'
              ? 'text-purple-600 dark:text-purple-400'
              : windPlancon.tone === 'alto'
                ? 'text-red-600 dark:text-red-400'
                : windPlancon.tone === 'moderado'
                  ? 'text-[#FF8244]'
                  : 'text-emerald-600 dark:text-emerald-400';
          const outrosQuadrantesPct = activeDist
            ? Math.max(0, Math.round((100 - activeDist.quadrante_norte_leste_pct - activeDist.quadrante_sul_pct) * 10) / 10)
            : 0;
          const serieDiariaDesc = (liveWindRose?.serie_diaria || []).slice().reverse();
          const serieDiariaVisible = windRoseShowAllDays ? serieDiariaDesc : serieDiariaDesc.slice(0, 14);
          const forecastDist =
            liveWindRose?.previsao?.[windRoseForecastHorizon] || liveWindRose?.previsao?.prox_7d;

          return (
            <div className="min-w-0 space-y-8">
              <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-8 space-y-6">
                {/* Cabeçalho */}
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div className="min-w-0">
                    <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                      <Compass className="w-6 h-6 text-[#FF8244]" />
                      Rosa dos Ventos — Rio das Ostras
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                      {pageFreshness.text} · Série histórica: {liveWindRose?.periodo_inicio || '—'} → {liveWindRose?.periodo_fim || '—'}
                    </p>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      {(activeDist?.total_amostras || 0) >= MIN_WIND_SAMPLES
                        ? `o vento predominante neste recorte vem de ${activeDist?.dir_predominante || 'direção variável'} com rajadas de até ${activeDist?.rajada_max_kmh?.toFixed(0) || '—'} km/h (${windPlancon.riscoLabel}).`
                        : `ainda há poucos registros no recorte atual (${activeDist?.total_amostras || 0} de ${MIN_WIND_SAMPLES} mínimos); alterne para "Últimos 7 Dias" para ver de onde sopra o vento sem viés.`}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {liveWindRose && activeDist && (
                      <div ref={windExportMenuRef} className="relative">
                        <button
                          type="button"
                          onClick={() => setWindExportMenuOpen((v) => !v)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
                            windExportMenuOpen
                              ? 'bg-[#FF8244] text-[#000000] border-[#FF8244]'
                              : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                          }`}
                        >
                          <Camera className={`w-3.5 h-3.5 ${windExportMenuOpen ? 'text-[#000000]' : 'text-[#FF8244]'}`} />
                          <span>Salvar Instagram</span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${windExportMenuOpen ? 'rotate-180' : ''}`} />
                        </button>

                        {windExportMenuOpen && (
                          <div className="absolute left-0 sm:left-auto sm:right-0 top-full mt-1.5 z-30 w-80 max-w-[90vw] rounded-xl bg-white dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] shadow-xl p-3 space-y-2.5">
                            <div className="pb-2 border-b border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                Exportar Rosa dos Ventos em Ultra HD
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                PNG sem perda · 2160px (@tempoemriodasostras)
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                              <span className="text-slate-500 dark:text-[#E5E5E5]/70">Fundo da imagem:</span>
                              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#F7F8FA] dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                {(['auto', 'dark', 'light'] as const).map((t) => (
                                  <button
                                    key={t}
                                    type="button"
                                    onClick={() => setWindExportTheme(t)}
                                    className={`px-2 py-1 rounded text-[10px] font-semibold cursor-pointer transition-colors ${
                                      windExportTheme === t
                                        ? 'bg-[#FF8244] text-[#000000]'
                                        : 'text-slate-600 dark:text-[#E5E5E5]/75'
                                    }`}
                                  >
                                    {t === 'auto' ? 'Site' : t === 'dark' ? 'Escuro' : 'Claro'}
                                  </button>
                                ))}
                              </div>
                            </div>

                            {(() => {
                              const runWindExport = async (fmt: InstagramFormat) => {
                                setWindExportingFmt(fmt);
                                setWindExportDone(null);
                                try {
                                  const useDark = windExportTheme === 'auto' ? isDark : windExportTheme === 'dark';
                                  await exportWindRoseToInstagramPng({
                                    distribution: activeDist,
                                    stationLabel: activeLabel,
                                    periodLabel: activePeriodLabel,
                                    stations: liveWindRose.estacoes,
                                    binsMeta: liveWindRose.faixas_velocidade,
                                    format: fmt,
                                    darkTheme: useDark,
                                    siteBase: SITE_BASE,
                                  });
                                  setWindExportDone(
                                    fmt === 'story' ? 'Stories 9:16 salvo em Ultra HD!' : 'Post 4:5 salvo em 3240×4050!'
                                  );
                                  window.setTimeout(() => setWindExportDone(null), 3500);
                                } catch (err) {
                                  console.error('Erro ao exportar rosa dos ventos:', err);
                                } finally {
                                  setWindExportingFmt(null);
                                }
                              };
                              return (
                                <div className="space-y-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    disabled={windExportingFmt !== null}
                                    onClick={() => runWindExport('story')}
                                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <Smartphone className="w-4 h-4 text-[#FF8244] shrink-0" />
                                      <div>
                                        <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                          {windExportingFmt === 'story' ? 'Gerando Stories...' : 'Stories Instagram (9:16)'}
                                        </div>
                                        <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                          Até 3240 × 5760 px · Ultra HD PNG
                                        </div>
                                      </div>
                                    </div>
                                    <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                  </button>

                                  <button
                                    type="button"
                                    disabled={windExportingFmt !== null}
                                    onClick={() => runWindExport('post')}
                                    className="w-full flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#14213D] hover:border-[#FF8244] text-left transition-colors cursor-pointer disabled:opacity-60"
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <Square className="w-4 h-4 text-[#FF8244] shrink-0" />
                                      <div>
                                        <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                          {windExportingFmt === 'post' ? 'Gerando Post...' : 'Post Feed Instagram (4:5)'}
                                        </div>
                                        <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                          3240 × 4050 px · Ultra HD PNG
                                        </div>
                                      </div>
                                    </div>
                                    <Download className="w-4 h-4 text-[#FF8244] shrink-0" />
                                  </button>
                                </div>
                              );
                            })()}
                            {windExportDone && (
                              <div className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                                {windExportDone}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                    <span className="font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                      Atualizado: <strong className="text-[#14213D] dark:text-white">{liveWindRose?.atualizacao_brt || '--'}</strong>
                    </span>
                  </div>
                </div>

                {showSub('rosa') && (
                  <div className="space-y-6">
                    {/* Controles de Período e Estação */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65 mr-1">
                          Período:
                        </span>
                        {(['hoje', '7d', '30d', 'mes_atual', 'historico'] as WindRosePeriodKey[]).map((pk) => (
                          <button
                            key={pk}
                            type="button"
                            onClick={() => setWindRosePeriod(pk)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                              windRosePeriod === pk
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            {periodLabels[pk]}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65 mr-1">
                          Estação:
                        </span>
                        <button
                          type="button"
                          onClick={() => setWindRoseStation('REDE')}
                          className={`px-2.5 py-1 rounded-md text-xs font-mono border transition-colors cursor-pointer ${
                            windRoseStation === 'REDE'
                              ? 'bg-[#FF8244]/15 text-[#FF8244] border-[#FF8244] font-bold'
                              : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                          }`}
                        >
                          Rede Municipal (Geral)
                        </button>
                        {(liveWindRose?.estacoes || []).map((st) => (
                          <button
                            key={st.codigo}
                            type="button"
                            onClick={() => setWindRoseStation(st.codigo)}
                            className={`px-2.5 py-1 rounded-md text-xs font-mono border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                              windRoseStation === st.codigo
                                ? 'bg-[#FF8244]/15 text-[#FF8244] border-[#FF8244] font-bold'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${st.online ? 'bg-emerald-500' : 'bg-slate-400'}`}
                            />
                            <span>{st.nome}</span>
                          </button>
                        ))}
                      </div>
                    </div>

                    {activeDist ? (
                      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                        {/* Gráfico Polar */}
                        <div className="lg:col-span-7 p-4 sm:p-5 rounded-xl bg-[#F7F8FA]/70 dark:bg-[#0B1324]/80 border border-[#E5E5E5] dark:border-[#233354] space-y-4">
                          <WindRoseChart
                            distribution={activeDist}
                            binsMeta={liveWindRose?.faixas_velocidade}
                            isDark={isDark}
                            title={`${activeLabel} · ${activePeriodLabel}`}
                            subtitle={`${activeDist.total_amostras} leituras · Calmarias (<5 km/h): ${activeDist.calmo_pct}%`}
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                            <div className="flex flex-wrap items-center gap-3">
                              {(liveWindRose?.faixas_velocidade || []).map((bm) => (
                                <span
                                  key={bm.id}
                                  className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80"
                                >
                                  <span
                                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                                    style={{ backgroundColor: bm.cor_hex }}
                                  />
                                  <span>{bm.short_label} km/h</span>
                                </span>
                              ))}
                            </div>
                            <span className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                              Seta = vetor médio resultante (de onde o vento sopra)
                            </span>
                          </div>
                        </div>

                        {/* Painel Lateral de Análise */}
                        <div className="lg:col-span-5 space-y-4">
                          <div className="grid grid-cols-2 gap-3">
                            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                                Predominância
                              </div>
                              {(activeDist.total_amostras || 0) >= MIN_WIND_SAMPLES ? (
                                <>
                                  <div className="text-2xl font-mono font-bold text-[#FF8244] mt-1">
                                    {activeDist.dir_predominante}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-600 dark:text-[#E5E5E5]/80 mt-0.5">
                                    {activeDist.dir_predominante_pct}% no setor ({activeDist.dir_predominante_deg ?? '—'}°)
                                  </div>
                                </>
                              ) : (
                                <div className="text-xs font-mono text-amber-700 dark:text-amber-300 mt-1.5 leading-snug">
                                  Amostra insuficiente no momento ({activeDist.total_amostras}/{MIN_WIND_SAMPLES})
                                </div>
                              )}
                            </div>

                            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                                Vetor Resultante
                              </div>
                              {(activeDist.total_amostras || 0) >= MIN_WIND_SAMPLES ? (
                                <>
                                  <div className="text-2xl font-mono font-bold text-[#14213D] dark:text-white mt-1">
                                    {activeDist.dir_vetorial_cardeal}{' '}
                                    <span className="text-sm font-normal text-slate-500">
                                      ({activeDist.dir_vetorial_graus ?? '—'}°)
                                    </span>
                                  </div>
                                  <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 mt-0.5">
                                    Persistência: {activeDist.persistencia_pct}%
                                  </div>
                                </>
                              ) : (
                                <div className="text-xs font-mono text-amber-700 dark:text-amber-300 mt-1.5 leading-snug">
                                  Aguardando mín. {MIN_WIND_SAMPLES} registros
                                </div>
                              )}
                            </div>

                            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                                Vento Sustentado
                              </div>
                              <div className="text-2xl font-mono font-bold text-[#14213D] dark:text-white tabular-nums mt-1">
                                {activeDist.vel_media_kmh.toFixed(1)}{' '}
                                <span className="text-xs font-normal text-slate-500">km/h</span>
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                                Máx sustentado: {activeDist.vel_max_kmh.toFixed(1)} km/h
                              </div>
                            </div>

                            <div className="p-3.5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354]">
                              <div className="text-[10px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/65">
                                Rajada Máxima
                              </div>
                              <div className="text-2xl font-mono font-bold text-[#FF8244] tabular-nums mt-1">
                                {activeDist.rajada_max_kmh.toFixed(1)}{' '}
                                <span className="text-xs font-normal text-slate-500">km/h</span>
                              </div>
                              <div className={`text-[11px] font-semibold mt-0.5 ${windPlanconColor}`}>
                                {windPlancon.riscoLabel} · {windPlancon.beaufort}
                              </div>
                            </div>
                          </div>

                          {/* Divisão por Quadrantes */}
                          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                            <div className="flex items-center justify-between text-xs font-semibold text-[#14213D] dark:text-white">
                              <span>Regimes por Quadrante</span>
                              <span className="text-[10px] font-mono text-slate-500">
                                {activeDist.amostras_validas_dir} amostras direcionais
                              </span>
                            </div>
                            {(activeDist.total_amostras || 0) >= MIN_WIND_SAMPLES ? (
                              [
                                {
                                  label: 'Alísios / ASAS (N–NE–ENE–L)',
                                  pct: activeDist.quadrante_norte_leste_pct,
                                  color: '#10B981',
                                },
                                {
                                  label: 'Frentes / Marítimo Sul (SE–S–SO)',
                                  pct: activeDist.quadrante_sul_pct,
                                  color: '#FF8244',
                                },
                                {
                                  label: 'Brisa Terrestre / Oeste (OSO–ONO–NNO–ESE)',
                                  pct: outrosQuadrantesPct,
                                  color: '#0EA5E9',
                                },
                              ].map((q) => (
                                <div key={q.label} className="space-y-1">
                                  <div className="flex justify-between text-[11px] font-mono">
                                    <span className="text-slate-600 dark:text-[#E5E5E5]/80">{q.label}</span>
                                    <strong className="text-[#14213D] dark:text-white tabular-nums">{q.pct.toFixed(1)}%</strong>
                                  </div>
                                  <div className="w-full h-2 rounded-full bg-slate-200 dark:bg-[#14213D] overflow-hidden">
                                    <div
                                      className="h-full rounded-full transition-all"
                                      style={{ width: `${Math.min(100, q.pct)}%`, backgroundColor: q.color }}
                                    />
                                  </div>
                                </div>
                              ))
                            ) : (
                              <div className="text-xs font-mono text-amber-700 dark:text-amber-300">
                                Amostra insuficiente no momento ({activeDist.total_amostras} de {MIN_WIND_SAMPLES} registros mínimos para percentuais confiáveis).
                              </div>
                            )}
                          </div>

                          {/* Top 5 Setores */}
                          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5">
                            <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                              Top 5 Direções no Período
                            </div>
                            {(activeDist.total_amostras || 0) < MIN_WIND_SAMPLES ? (
                              <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                                Amostra insuficiente no momento — utilize &quot;Últimos 7 Dias&quot; ou &quot;Últimos 30 Dias&quot;.
                              </div>
                            ) : topSectors.length > 0 ? (
                              topSectors.map((sec) => (
                                <div key={sec.idx} className="flex items-center justify-between gap-3 text-xs font-mono">
                                  <span className="w-10 font-bold text-[#14213D] dark:text-white">{sec.cardeal}</span>
                                  <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-[#14213D] overflow-hidden">
                                    <div
                                      className="h-full rounded-full bg-[#FF8244]"
                                      style={{
                                        width: `${Math.min(100, (sec.pct / Math.max(1, topSectors[0].pct)) * 100)}%`,
                                      }}
                                    />
                                  </div>
                                  <span className="w-12 text-right font-semibold text-[#14213D] dark:text-white tabular-nums">
                                    {sec.pct.toFixed(1)}%
                                  </span>
                                  <span className="w-24 text-right text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/70 tabular-nums">
                                    {sec.vel_media_kmh.toFixed(1)} · raj {sec.rajada_max_kmh.toFixed(0)}
                                  </span>
                                </div>
                              ))
                            ) : (
                              <div className="text-xs text-slate-500">Sem registros direcionais suficientes neste filtro.</div>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="p-6 rounded-xl border border-[#E5E5E5] dark:border-[#233354] text-sm text-slate-500">
                        Carregando distribuição dos ventos...
                      </div>
                    )}

                    {/* Comparativo por Estação ao Vivo */}
                    {(liveWindRose?.estacoes || []).length > 0 && (
                      <div className="space-y-3 pt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-sm font-display font-semibold text-[#14213D] dark:text-white">
                            Vento Agora e Predominância por Estação (Tempo Real)
                          </h3>
                          <span className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                            Clique em uma estação para focar a Rosa dos Ventos
                          </span>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                          {liveWindRose!.estacoes.map((st) => {
                            const isSel = windRoseStation === st.codigo;
                            const distSt = st.periodos?.[windRosePeriod];
                            return (
                              <button
                                key={st.codigo}
                                type="button"
                                onClick={() => setWindRoseStation(isSel ? 'REDE' : st.codigo)}
                                className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer space-y-2 ${
                                  isSel
                                    ? 'bg-[#FF8244]/10 border-[#FF8244] shadow-xs'
                                    : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]/70'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="text-xs font-bold text-[#14213D] dark:text-white truncate">
                                      {st.nome}
                                    </div>
                                    <div className="text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                                      {st.codigo} · {st.costeira ? 'Orla' : 'Interior'}
                                    </div>
                                  </div>
                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[9.5px] font-mono font-bold ${
                                      st.online
                                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                                        : 'bg-slate-200 dark:bg-[#14213D] text-slate-500'
                                    }`}
                                  >
                                    {st.online ? 'ONLINE' : 'HIST.'}
                                  </span>
                                </div>

                                <div className="flex items-center gap-2.5 pt-1">
                                  <div
                                    className="w-8 h-8 rounded-full bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] flex items-center justify-center shrink-0"
                                    title="Seta aponta o fluxo para onde o vento sopra"
                                  >
                                    <ArrowUp
                                      className="w-4 h-4 text-[#FF8244]"
                                      style={{
                                        transform: `rotate(${((st.dir_atual_graus ?? distSt?.dir_vetorial_graus ?? 0) + 180) % 360}deg)`,
                                      }}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-sm font-mono font-bold text-[#14213D] dark:text-white">
                                      {st.dir_atual_cardeal || distSt?.dir_predominante || '--'}{' '}
                                      <span className="text-[11px] font-normal text-slate-500">
                                        {st.vento_atual_kmh !== null ? `${st.vento_atual_kmh.toFixed(1)} km/h` : '--'}
                                      </span>
                                    </div>
                                    <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                      Raj máx hoje: {st.rajada_max_hoje_kmh !== null ? `${st.rajada_max_hoje_kmh.toFixed(1)}` : '--'} km/h
                                    </div>
                                  </div>
                                </div>

                                {distSt && (
                                  <div className="pt-1.5 border-t border-[#E5E5E5]/70 dark:border-[#233354] text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/75 flex justify-between">
                                    <span>Pred ({windRosePeriod}): <strong className="text-[#FF8244]">{distSt.dir_predominante}</strong></span>
                                    <span>{distSt.vel_media_kmh.toFixed(1)} km/h</span>
                                  </div>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {showSub('diario') && (
                  <div className="space-y-4 pt-6 border-t border-[#E5E5E5] dark:border-[#233354]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-[#FF8244]" />
                          Evolução Diária e Giro dos Ventos
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                          Fechamento diário automático consolidando direção predominante, vetor resultante, persistência, rajadas e entradas de Quadrante Sul.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('chuva');
                            setSubForTab('chuva', 'calendario');
                          }}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-[#FF8244] hover:border-[#FF8244] cursor-pointer inline-flex items-center gap-1.5"
                        >
                          <Calendar className="w-3.5 h-3.5" />
                          <span>Abrir Calendário (Chuva &amp; Vento)</span>
                        </button>
                        {serieDiariaDesc.length > 14 && (
                          <button
                            type="button"
                            onClick={() => setWindRoseShowAllDays((v) => !v)}
                            className="px-3 py-1.5 rounded-lg text-xs font-mono border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] cursor-pointer"
                          >
                            {windRoseShowAllDays ? 'Mostrar últimos 14 dias' : `Ver todos (${serieDiariaDesc.length} dias)`}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-[#F7F8FA] dark:bg-[#0B1324] text-[10.5px] font-mono uppercase text-slate-500 dark:text-[#E5E5E5]/70 border-b border-[#E5E5E5] dark:border-[#233354]">
                          <tr>
                            <th className="px-3 py-2.5">Data</th>
                            <th className="px-3 py-2.5">Predominante</th>
                            <th className="px-3 py-2.5">Vetor / Persist.</th>
                            <th className="px-3 py-2.5">Vel. Máx / Méd.</th>
                            <th className="px-3 py-2.5">Rajada Máx</th>
                            <th className="px-3 py-2.5">Quad. Sul</th>
                            <th className="px-3 py-2.5">Regime Diário</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                          {serieDiariaVisible.map((row, idx) => {
                            const isToday = row.data_iso === liveWindRose?.data_referencia_iso || idx === 0;
                            const isSul = row.quadrante_sul_pct >= 35;
                            return (
                              <tr
                                key={row.data_iso}
                                onClick={() => {
                                  if (row.data_iso) {
                                    setSelectedCalendarIso(row.data_iso);
                                    setActiveTab('chuva');
                                    setSubForTab('chuva', 'calendario');
                                  }
                                }}
                                title="Clique para ver acumulado de chuva e comportamento completo do vento neste dia"
                                className={
                                  isToday
                                    ? 'bg-[#FF8244]/5 dark:bg-[#FF8244]/10 cursor-pointer'
                                    : 'bg-white dark:bg-[#14213D] hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 cursor-pointer'
                                }
                              >
                                <td className="px-3 py-2.5 font-mono font-semibold text-[#14213D] dark:text-white whitespace-nowrap">
                                  {row.data_br}
                                  {isToday && (
                                    <span className="ml-1.5 px-1.5 py-0.5 rounded bg-[#FF8244] text-[#000000] text-[9px] font-bold">
                                      HOJE
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 font-mono font-bold text-[#FF8244] whitespace-nowrap">
                                  <span className="inline-flex items-center gap-1.5">
                                    <ArrowUp
                                      className="w-3.5 h-3.5"
                                      style={{
                                        transform: `rotate(${((row.dir_vetorial_graus ?? 0) + 180) % 360}deg)`,
                                      }}
                                    />
                                    {row.dir_predominante}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 font-mono text-slate-600 dark:text-[#E5E5E5]/85 whitespace-nowrap">
                                  {row.dir_vetorial_cardeal} ({row.dir_vetorial_graus ?? '--'}°) · {row.persistencia_pct}%
                                </td>
                                <td className="px-3 py-2.5 font-mono tabular-nums text-[#14213D] dark:text-white whitespace-nowrap">
                                  <div className="font-semibold">{row.vel_max_kmh.toFixed(1)} km/h</div>
                                  <div className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/65">
                                    Méd.: {row.vel_media_kmh.toFixed(1)} km/h
                                  </div>
                                </td>
                                <td className="px-3 py-2.5 font-mono font-semibold tabular-nums text-[#14213D] dark:text-white">
                                  {row.rajada_max_kmh.toFixed(1)} km/h
                                </td>
                                <td className="px-3 py-2.5 font-mono tabular-nums">
                                  <span className={isSul ? 'text-[#FF8244] font-bold' : 'text-slate-500'}>
                                    {row.quadrante_sul_pct.toFixed(0)}%
                                  </span>
                                </td>
                                <td className="px-3 py-2.5 text-[11px] text-slate-600 dark:text-[#E5E5E5]/85">
                                  {row.regime}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {showSub('previsao') && liveWindRose?.previsao && (
                  <div className="space-y-5 pt-6 border-t border-[#E5E5E5] dark:border-[#233354]">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                          <Wind className="w-4 h-4 text-[#FF8244]" />
                          Rosa dos Ventos Prevista (7 Dias à Frente)
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75">
                          Projeção direcional e de rajadas em 10 metros · {liveWindRose.previsao.fontes}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {(
                          [
                            { id: 'hoje', label: 'Hoje' },
                            { id: 'prox_3d', label: 'Próx. 3 Dias' },
                            { id: 'prox_7d', label: 'Próx. 7 Dias' },
                          ] as const
                        ).map((hOpt) => (
                          <button
                            key={hOpt.id}
                            type="button"
                            onClick={() => setWindRoseForecastHorizon(hOpt.id)}
                            className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors cursor-pointer ${
                              windRoseForecastHorizon === hOpt.id
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                                : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354]'
                            }`}
                          >
                            {hOpt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                      <div className="lg:col-span-5 p-4 rounded-xl bg-[#F7F8FA]/70 dark:bg-[#0B1324]/80 border border-[#E5E5E5] dark:border-[#233354]">
                        {forecastDist && (
                          <WindRoseChart
                            distribution={forecastDist}
                            binsMeta={liveWindRose.faixas_velocidade}
                            isDark={isDark}
                            compact
                            title={
                              windRoseForecastHorizon === 'hoje'
                                ? 'Rosa Prevista · Hoje'
                                : windRoseForecastHorizon === 'prox_3d'
                                  ? 'Rosa Prevista · Próximos 3 Dias'
                                  : 'Rosa Prevista · 7 Dias'
                            }
                            subtitle={`Vetorial ${forecastDist.dir_vetorial_cardeal} · Persist. ${forecastDist.persistencia_pct}%`}
                          />
                        )}
                      </div>

                      <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {liveWindRose.previsao.dias.map((fd) => {
                          const hasShift = fd.quadrante_sul_pct >= 35 || fd.rajada_max_kmh >= 35;
                          return (
                            <div
                              key={fd.data_iso}
                              className={`p-3.5 rounded-xl border space-y-2 ${
                                hasShift
                                  ? 'bg-[#FF8244]/5 dark:bg-[#FF8244]/10 border-[#FF8244]/60'
                                  : 'bg-[#F7F8FA] dark:bg-[#0B1324] border-[#E5E5E5] dark:border-[#233354]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <div>
                                  <div className="text-xs font-bold text-[#14213D] dark:text-white">
                                    {fd.dia_semana} · {fd.data_br.slice(0, 5)}
                                  </div>
                                  <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/70">
                                    Persistência: {fd.persistencia_pct}% · Quad. Sul: {fd.quadrante_sul_pct}%
                                  </div>
                                </div>
                                <span
                                  className={`px-2 py-0.5 rounded font-mono text-[10px] font-bold whitespace-nowrap shrink-0 ${
                                    fd.rajada_max_kmh >= 40
                                      ? 'bg-[#FF8244] text-[#000000]'
                                      : 'bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white border border-[#E5E5E5] dark:border-[#233354]'
                                  }`}
                                >
                                  {fd.plancon_risco}
                                </span>
                              </div>

                              <div className="flex items-center justify-between pt-1">
                                <div className="flex items-center gap-2">
                                  <ArrowUp
                                    className="w-4 h-4 text-[#FF8244]"
                                    style={{
                                      transform: `rotate(${((fd.dir_vetorial_graus ?? 0) + 180) % 360}deg)`,
                                    }}
                                  />
                                  <span className="font-mono text-sm font-bold text-[#14213D] dark:text-white">
                                    {fd.dir_predominante}{' '}
                                    <span className="text-[11px] font-normal text-slate-500">
                                      ({fd.dir_vetorial_graus ?? '--'}°)
                                    </span>
                                  </span>
                                </div>
                                <div className="text-right font-mono text-xs">
                                  <div className="font-semibold text-[#14213D] dark:text-white">
                                    {fd.vel_min_kmh.toFixed(0)}–{fd.vel_max_kmh.toFixed(0)} km/h
                                  </div>
                                  <div className="text-[10.5px] text-[#FF8244]">
                                    Rajadas até {fd.rajada_max_kmh.toFixed(1)} km/h
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {showSub('quadrantes') && (
                  <div className="space-y-3 pt-6 border-t border-[#E5E5E5] dark:border-[#233354]">
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                      <Info className="w-4 h-4 text-[#FF8244]" />
                      Leitura Costeira dos Quadrantes em Rio das Ostras
                    </h2>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 text-xs">
                      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                        <div className="font-bold text-emerald-600 dark:text-emerald-400">
                          Quadrante Norte–Leste (N · NNE · NE · ENE · L)
                        </div>
                        <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                          Escoamento clássico da Alta Subtropical do Atlântico Sul (ASAS) e brisa marítima diurna. Mantém tempo mais aberto/quente; quando persistente por vários dias, favorece a ressurgência e água do mar mais fria nas praias.
                        </p>
                      </div>
                      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                        <div className="font-bold text-[#FF8244]">
                          Quadrante Sul–Sudeste (SE · SSE · S · SSO · SO)
                        </div>
                        <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                          Assinatura de entrada ou retaguarda de frentes frias e cavados oceânicos. Costuma acompanhar aumento de nebulosidade, chuva orográfica/frontal, queda térmica e elevação das ondas em Costazul e Mar do Norte.
                        </p>
                      </div>
                      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                        <div className="font-bold text-sky-600 dark:text-sky-400">
                          Brisa Continental (O · ONO · NO) &amp; Persistência
                        </div>
                        <p className="text-slate-600 dark:text-[#E5E5E5]/80 leading-relaxed">
                          Frequente nas madrugadas (escoamento continente→mar) ou em aquecimento pré-frontal antes da virada do tempo. Persistência alta (&gt;70%) indica regime firme; baixa (&lt;45%) sinaliza giro de ventos no dia.
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            </div>
          );
        })()}

        {/* ================= ABA 6: BOLETIM 16 TURNOS ================= */}
        {activeTab === 'boletim' && (
          <div className="space-y-8">
            {showSub('turnos') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white">
                      Precipitação por Turno Operacional
                    </h1>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                      Distribuição por turnos do dia · {pageFreshness.text}
                    </p>
                    <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                      o boletim compara modelos meteorológicos nacionais e globais por período (madrugada, manhã, tarde e noite) para indicar os horários com mais chance de chuva ou vento forte.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {boletimMeta?.analise_precipitacao_multifonte?.acumulado_3dias_media !== undefined && (
                      <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80">
                        Total 3D: <strong className="text-[#14213D] dark:text-white tabular-nums">{boletimMeta.analise_precipitacao_multifonte.acumulado_3dias_media.toFixed(1)} mm</strong>
                      </span>
                    )}
                    {boletimMeta?.analise_precipitacao_multifonte?.acumulado_semana_media !== undefined && (
                      <span className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80">
                        Semana: <strong className="text-[#FF8244] tabular-nums">{boletimMeta.analise_precipitacao_multifonte.acumulado_semana_media.toFixed(1)} mm</strong>
                      </span>
                    )}
                    <button
                      onClick={() => setShowFullBoletimTable((v) => !v)}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] text-[#14213D] dark:text-[#E5E5E5] cursor-pointer transition-colors"
                    >
                      {showFullBoletimTable ? 'Ver Cards por Dia' : 'Ver Tabela Completa dos Turnos'}
                    </button>
                  </div>
                </div>

                {/* Projeção Diária de Precipitação (Hoje + 7 Dias) — Layout Desembolado em Mini-Cards */}
                {(() => {
                  const multifonte = (boletimMeta as any)?.analise_precipitacao_multifonte;
                  if (!multifonte) return null;

                  let dias: { label: string; data?: string; val: number; prob?: number; p25?: number; p90?: number }[] = [];
                  if (Array.isArray(multifonte.previsto_por_dia) && multifonte.previsto_por_dia.length > 0) {
                    dias = multifonte.previsto_por_dia.map((p: any, i: number) => ({
                      label: p.dia_semana ? p.dia_semana.slice(0, 3) : `Dia ${i + 1}`,
                      data: p.data_br ? p.data_br.slice(0, 5) : '',
                      val: Number(p.chuva_media_modelos_mm ?? 0),
                      prob: p.probabilistico?.probabilidade_pct ?? p.chuva_prob_pct,
                      p25: p.probabilistico?.p25_mm ?? p.chuva_p25_mm,
                      p90: p.probabilistico?.p90_teto_mm ?? p.chuva_p90_teto_mm,
                    }));
                  } else if (typeof multifonte.acumulado_semana_formula === 'string') {
                    const regex = /(\d+(?:\.\d+)?)\s*mm\s*\(([^)]+)\)/g;
                    let match;
                    while ((match = regex.exec(multifonte.acumulado_semana_formula)) !== null) {
                      dias.push({ label: match[2].trim(), val: parseFloat(match[1]) });
                    }
                  }

                  if (dias.length === 0) return null;

                  const totalVal =
                    typeof multifonte.acumulado_semana_media === 'number'
                      ? multifonte.acumulado_semana_media
                      : dias.reduce((acc, d) => acc + d.val, 0);

                  return (
                    <div className="p-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] space-y-3 shadow-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5 border-b border-[#E5E5E5] dark:border-[#233354]">
                        <div className="flex items-center gap-2">
                          <CloudRain className="w-4 h-4 text-[#FF8244] shrink-0" />
                          <div>
                            <h3 className="font-semibold text-xs text-[#14213D] dark:text-white">
                              Previsão Diária de Chuva — Hoje + 7 Dias
                            </h3>
                            <p className="text-[10px] text-slate-500 dark:text-[#E5E5E5]/70">
                              Cálculo probabilístico híbrido: fontes oficiais brasileiras (INMET COSMO/VIME · CPTEC WRF/Prob · INEA RH-VIII) + Globais (ECMWF 9km · GFS · ICON)
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-xs">
                          {multifonte.acumulado_3dias_media !== undefined && (
                            <span className="hidden sm:inline-flex px-2.5 py-1 rounded-md text-[11px] bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/80">
                              Total 3 Dias: <strong className="ml-1 text-[#14213D] dark:text-white">{Number(multifonte.acumulado_3dias_media).toFixed(1)} mm</strong>
                            </span>
                          )}
                          <span className="px-3 py-1 rounded-md font-bold bg-[#FF8244]/10 dark:bg-[#FF8244]/15 text-[#FF8244] border border-[#FF8244]/40">
                            Total 7 Dias: {totalVal.toFixed(1)} mm
                          </span>
                        </div>
                      </div>

                      {/* Grade dos 8 dias clicável para inspeção das fontes */}
                      <div className="grid grid-cols-4 sm:grid-cols-8 gap-2">
                        {dias.map((d, idx) => {
                          const rcPlancon = classifyRainPlancon(d.val);
                          const isChuvaExpressiva = d.val >= 20;
                          const isSelected = selectedRainSourceDayIdx === idx;
                          return (
                            <button
                              type="button"
                              key={idx}
                              onClick={() => setSelectedRainSourceDayIdx(idx)}
                              className={`p-2 rounded-lg border text-center flex flex-col justify-between items-center transition-all cursor-pointer bg-[#F7F8FA] dark:bg-[#0B1324] ${
                                isSelected
                                  ? 'ring-2 ring-[#FF8244] border-[#FF8244] text-[#14213D] dark:text-white shadow-sm'
                                  : isChuvaExpressiva
                                  ? 'border-[#FF8244]/50 text-[#14213D] dark:text-white shadow-2xs hover:border-[#FF8244]'
                                  : 'border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5] hover:border-[#FF8244]/60'
                              }`}
                            >
                              <span className="text-[11px] font-semibold text-slate-600 dark:text-[#E5E5E5]/80">
                                {d.label}
                              </span>
                              {d.data && (
                                <span className="text-[9px] font-mono text-slate-400 dark:text-[#E5E5E5]/60">
                                  {d.data}
                                </span>
                              )}
                              <div className="my-1">
                                <span
                                  className={`font-mono text-sm font-bold tabular-nums ${
                                    isChuvaExpressiva
                                      ? 'text-[#FF8244]'
                                      : d.val > 0
                                      ? 'text-[#14213D] dark:text-white'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {d.val.toFixed(1)}
                                </span>
                                <span className="text-[9px] font-mono text-slate-400 ml-0.5">mm</span>
                              </div>
                              {d.prob !== undefined && (
                                <span className="text-[8.5px] font-mono font-semibold text-slate-500 dark:text-[#E5E5E5]/75">
                                  Prob {d.prob}%
                                </span>
                              )}
                              {d.p25 !== undefined && d.p90 !== undefined && (
                                <span className="text-[8px] font-mono text-slate-400 dark:text-[#E5E5E5]/60">
                                  {Number(d.p25).toFixed(1)}–{Number(d.p90).toFixed(1)}
                                </span>
                              )}
                              {d.val >= 70 ? (
                                <span
                                  className="px-1 py-0.5 rounded text-[8px] font-bold bg-red-500/15 text-red-500 mt-0.5"
                                  title={rcPlancon.regra}
                                >
                                  {rcPlancon.curto}
                                </span>
                              ) : d.val >= 20 ? (
                                <span
                                  className="px-1 py-0.5 rounded text-[8px] font-bold bg-[#FF8244]/15 text-[#FF8244] mt-0.5"
                                  title={rcPlancon.regra}
                                >
                                  {rcPlancon.curto}
                                </span>
                              ) : d.val >= 0.2 ? (
                                <span
                                  className="text-[8px] text-slate-500 dark:text-[#E5E5E5]/70 font-medium mt-0.5"
                                  title={rcPlancon.regra}
                                >
                                  {rcPlancon.curto}
                                </span>
                              ) : (
                                <span className="text-[8px] text-slate-400 mt-0.5" title={rcPlancon.regra}>
                                  Seco
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>

                      {/* Cálculo Probabilístico & Comparativo 100% Fontes Oficiais Brasileiras */}
                      {(() => {
                        const selDia = multifonte.previsto_por_dia?.[selectedRainSourceDayIdx] || multifonte.previsto_por_dia?.[0];
                        if (!selDia?.fontes) return null;
                        const fn = selDia.fontes;
                        const prob = selDia.probabilistico || {};
                        const liveStatus = multifonte.fontes_ao_vivo_status;
                        const p25 = Number(prob.p25_mm ?? selDia.chuva_p25_mm ?? 0);
                        const p50 = Number(prob.p50_mm ?? selDia.chuva_media_modelos_mm ?? 0);
                        const p75 = Number(prob.p75_mm ?? selDia.chuva_p75_mm ?? p50);
                        const p90 = Number(prob.p90_teto_mm ?? selDia.chuva_p90_teto_mm ?? selDia.chuva_pico_convectivo_mm ?? p75);
                        const probPct = prob.probabilidade_pct ?? selDia.chuva_prob_pct ?? '--';
                        const radarEst = fn.inea_radartool_estagio || multifonte.inea_radartool?.estagio || '--';
                        return (
                          <div className="p-3.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3 text-[11px]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#14213D] dark:text-white">
                                Cálculo Probabilístico (Oficiais BR + ECMWF / GFS / ICON) — {selDia.dia_semana} ({selDia.data_br})
                              </span>
                              <span className="font-mono text-[10px] text-slate-500 dark:text-[#E5E5E5]/70">
                                {liveStatus?.atualizado_em_brt
                                  ? `Reanálise ao vivo: ${liveStatus.atualizado_em_brt} (${liveStatus.fontes_respondedoras?.length || 0} fontes ativas)`
                                  : `Emissão: ${boletimMeta?.emissao || '--'}`}
                              </span>
                            </div>

                            {/* Quantis Probabilísticos */}
                            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 font-mono">
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">Mín. Provável (P25)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white">{p25.toFixed(1)} mm</div>
                              </div>
                              <div className="p-2 rounded bg-[#FF8244]/10 dark:bg-[#FF8244]/15 border border-[#FF8244]/40">
                                <div className="text-[9px] uppercase text-[#FF8244] font-bold">Consenso (P50)</div>
                                <div className="font-bold text-[#14213D] dark:text-white">{p50.toFixed(1)} mm</div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">Cenário Alto (P75)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white">{p75.toFixed(1)} mm</div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">Teto Prob. (P90)</div>
                                <div className="font-semibold text-[#FF8244]">{p90.toFixed(1)} mm</div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">Prob. Chuva</div>
                                <div className="font-bold text-[#14213D] dark:text-white">
                                  {probPct}% {prob.qtd_fontes_numericas ? `(${prob.qtd_fontes_numericas} f.)` : ''}
                                </div>
                              </div>
                            </div>

                            {/* Detalhamento Completo: 12 Blocos (Fontes Brasileiras + Globais ECMWF/GFS/ICON) */}
                            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 font-mono">
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">INMET COSMO 7×7km</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.inmet_cosmo_meteograma_mm !== null && fn.inmet_cosmo_meteograma_mm !== undefined
                                    ? `${Number(fn.inmet_cosmo_meteograma_mm).toFixed(1)} mm`
                                    : '—'}
                                  {fn.inmet_cosmo_rodada ? ` (${fn.inmet_cosmo_rodada})` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">INMET VIME (2.8 / 7km)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.inmet_vime_cosmo28_faixa ? `2.8: ${fn.inmet_vime_cosmo28_faixa}` : ''}
                                  {fn.inmet_vime_cosmo28_faixa && fn.inmet_vime_cosmo7_faixa ? ' · ' : ''}
                                  {fn.inmet_vime_cosmo7_faixa ? `7km: ${fn.inmet_vime_cosmo7_faixa}` : (!fn.inmet_vime_cosmo28_faixa ? '—' : '')}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">INMET 3304524 / Avisos</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.inmet_aviso_id ? `Aviso nº ${fn.inmet_aviso_id}` : (fn.inmet_resumo || 'Sem aviso / variável')}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">CPTEC WRF (3866)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.cptec_wrf_mm !== null && fn.cptec_wrf_mm !== undefined ? `${Number(fn.cptec_wrf_mm).toFixed(1)} mm` : '—'}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">CPTEC Multimodel / Mun.</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.cptec_multimodel_mm !== null && fn.cptec_multimodel_mm !== undefined ? `${Number(fn.cptec_multimodel_mm).toFixed(1)} mm` : '—'}
                                  {(fn.cptec_municipal_prob_pct ?? fn.cptec_multimodel_prob_pct) !== null && (fn.cptec_municipal_prob_pct ?? fn.cptec_multimodel_prob_pct) !== undefined ? ` · ${fn.cptec_municipal_prob_pct ?? fn.cptec_multimodel_prob_pct}%` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">CPTEC Mapa P≥5mm</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.cptec_prob_p05_pct !== null && fn.cptec_prob_p05_pct !== undefined ? `${fn.cptec_prob_p05_pct}%` : 'Disponível D+0 a D+2'}
                                  {fn.cptec_chuva_intensa ? ` · ${fn.cptec_chuva_intensa}` : ''}
                                  {fn.cptec_tempo_severo && fn.cptec_tempo_severo_nivel && fn.cptec_tempo_severo_nivel > 0 ? ` · Sev. ${fn.cptec_tempo_severo}` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">INEA Cheias &amp; RadarTool</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug">
                                  {fn.inea_faixa_municipio_mm || fn.inea_faixa_bacia_mm || 'Boletim INEA apenas D+0/D+1'} · Radar: {radarEst === '--' ? 'Indisp.' : radarEst}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">ECMWF IFS (9 km)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug" title="Modelo europeu ECMWF IFS">
                                  {fn.ecmwf_ifs_mm !== null && fn.ecmwf_ifs_mm !== undefined ? `${Number(fn.ecmwf_ifs_mm).toFixed(1)} mm` : '—'}
                                  {fn.ecmwf_ifs_prob_pct !== null && fn.ecmwf_ifs_prob_pct !== undefined ? ` (${fn.ecmwf_ifs_prob_pct}%)` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">NOAA GFS (Global)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug" title="Modelo norte-americano NOAA GFS">
                                  {fn.gfs_mm !== null && fn.gfs_mm !== undefined ? `${Number(fn.gfs_mm).toFixed(1)} mm` : '—'}
                                  {fn.gfs_prob_pct !== null && fn.gfs_prob_pct !== undefined ? ` (${fn.gfs_prob_pct}%)` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">DWD ICON (13 km)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white break-words leading-snug" title="Modelo alemão DWD ICON">
                                  {fn.icon_mm !== null && fn.icon_mm !== undefined ? `${Number(fn.icon_mm).toFixed(1)} mm` : '—'}
                                  {fn.icon_prob_pct !== null && fn.icon_prob_pct !== undefined ? ` (${fn.icon_prob_pct}%)` : ''}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">VIME PWAT / CAPE</div>
                                <div className="font-semibold text-[#14213D] dark:text-white" title={`PWAT ${fn.vime_dia?.pwat_faixa || fn.inmet_vime_pwat_faixa || '--'} | CAPE ${fn.vime_dia?.cape_faixa || fn.inmet_vime_cape_faixa || '--'}`}>
                                  PW {fn.vime_dia?.pwat_faixa || fn.inmet_vime_pwat_faixa || '--'} · CAPE {fn.vime_dia?.cape_faixa || fn.inmet_vime_cape_faixa || '--'}
                                </div>
                              </div>
                              <div className="p-2 rounded bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354]">
                                <div className="text-[9px] uppercase text-slate-400">Obs. Hoje (Estações)</div>
                                <div className="font-semibold text-[#14213D] dark:text-white">
                                  {fn.observado_hoje_media_mm !== null && fn.observado_hoje_media_mm !== undefined
                                    ? `${Number(fn.observado_hoje_media_mm).toFixed(1)} mm (máx ${Number(fn.observado_hoje_max_mm ?? 0).toFixed(1)})`
                                    : 'Dia futuro'}
                                </div>
                              </div>
                            </div>
                            {(() => {
                              const vd: Record<string, any> | null = fn.vime_dia || (boletimMeta as any)?.vime_inmet?.daily_vime_vars?.[selDia.data_iso] || null;
                              if (!vd) return null;
                              const ur850Txt = vd.ur850_max_pct !== undefined && vd.ur850_max_pct !== null
                                ? (Number(vd.ur850_max_pct) <= 35 ? '< 50%' : `${vd.ur850_max_pct}%`)
                                : '--';
                              const rajVimeTxt = vd.rajada_max_kmh && Number(vd.rajada_max_kmh) >= 50.4
                                ? `${Number(vd.rajada_max_kmh).toFixed(0)} km/h`
                                : '< 50 km/h (<14 m/s)';
                              return (
                                <div className="mt-2 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
                                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                                    Variáveis Atmosféricas Extraídas do INMET VIME ({vd.fonte_termica || 'COSMO'} · 0h–174h · {vd.parametros_lidos || '--'} vars)
                                  </div>
                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px]">
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Índice K / Cisalhamento</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        K {vd.k_index_max ?? '--'} · Cisal {vd.cisal_250_500_max_ms ?? '--'} m/s{vd.jato200_max_ms ? ` · Jato ${vd.jato200_max_ms}` : ''}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Vento 10m / Corr. &amp; Vort. 500</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        V10m {vd.vento10m_media_kmh ?? '--'}–{vd.vento10m_max_kmh ?? '--'} km/h · Vort {vd.vort500_min ?? '--'}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">PNMM / Geopotencial (SE)</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        {vd.pressao_sistema_se || 'Monitoramento sinótico'}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Acum. 24h / 7d &amp; Ext. CPTEC</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        24h {vd.prec24h_cosmo7_peak_mm ?? vd.prec24h_cosmo7_mm ?? '--'}mm{vd.prec7d_acum_mm ? ` · 7d ${vd.prec7d_acum_mm}mm` : ''}
                                        {(fn.cptec_tmin_ext_c != null || fn.cptec_tmax_ext_c != null) ? ` · Ext. CPTEC ${safeDisplayNumber(fn.cptec_tmin_ext_c)}–${safeDisplayNumber(fn.cptec_tmax_ext_c, '°C')}` : ''}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Temp. 2m / UR 2m (VIME)</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        {vd.temp_min_c ?? '--'}–{vd.temp_max_c ?? '--'}°C · {vd.ur_min_pct ?? '--'}–{vd.ur_max_pct ?? '--'}%
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Chuva 1h / 6h & Rajada VIME</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        {vd.prec1h_sum_mm !== undefined ? `1h: ${vd.prec1h_sum_mm}mm · ` : ''}{vd.prec6h_sum_mm !== undefined ? `6h: ${vd.prec6h_sum_mm}mm · ` : ''}{rajVimeTxt}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">CAPE / Showalter / Total Totals</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        {vd.cape_max_jkg ?? '--'} J/kg · Kshow {vd.showalter_min ?? '--'} · TT {vd.total_totals_max ?? '--'}
                                      </span>
                                    </div>
                                    <div className="p-1.5 rounded bg-white/70 dark:bg-[#14213D]/70 border border-[#E5E5E5] dark:border-[#233354]">
                                      <span className="text-slate-400 block text-[9px]">Nuvens / Ômega 850 / UR 850</span>
                                      <span className="font-semibold text-[#14213D] dark:text-white">
                                        Nuv {vd.nuvem_total_media_pct ?? '--'}% · Ω {vd.omega850_min_pas ?? '--'} · UR850 {ur850Txt}
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()}

                {!showFullBoletimTable ? (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                      {boletimDates.map((d) => (
                        <button
                          key={d.data_iso}
                          onClick={() => setSelectedBoletimDate(d.data_iso)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap cursor-pointer transition-colors ${
                            (selectedBoletimDate || boletimDates[0]?.data_iso) === d.data_iso
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                              : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                          }`}
                        >
                          {formatDateBr(d.data_iso)} · {d.dia_semana}
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                      {activeBoletimShifts.map((s) => (
                        <div
                          key={`${s.data_iso}-${s.turno}`}
                          className="p-5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2.5"
                        >
                          <div className="flex items-baseline justify-between">
                            <span className="font-semibold text-sm text-[#14213D] dark:text-white">{s.turno}</span>
                            <span className="font-mono text-xs text-slate-500 dark:text-[#E5E5E5]/65">
                              {s.temp_min}° – {s.temp_max}°C
                            </span>
                          </div>
                          <div className="font-mono text-2xl font-semibold text-[#FF8244] tabular-nums">
                            {s.chuva_media.toFixed(1)} <span className="text-xs font-normal text-slate-500">mm</span>
                          </div>
                          <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 space-y-0.5 font-mono">
                            <div>Prob: {s.chuva_prob ?? '--'}% · {s.taxa_horaria_txt || ''}</div>
                            <div>Vento: {s.vento_dir} {s.vento_vel_media} km/h (Raj. {s.rajada_max})</div>
                            <div>Umid: {s.umid_min}–{s.umid_max}% · {s.pressao_hpa} hPa</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="space-y-1">
                    <div className="sm:hidden text-[11px] font-mono text-[#C2410C] dark:text-[#FFA06B] text-right">
                      → Deslize a tabela para o lado
                    </div>
                    <div className="overflow-x-auto rounded-lg border border-[#E5E5E5]/60 dark:border-[#233354]/60">
                    <table className="w-full min-w-[680px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-[#E5E5E5] dark:border-[#233354] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/65">
                          <th className="py-2.5 pr-3 font-medium">Data</th>
                          <th className="py-2.5 px-3 font-medium">Turno</th>
                          <th className="py-2.5 px-3 font-medium text-right">Temp (°C)</th>
                          <th className="py-2.5 px-3 font-medium text-right">Chuva</th>
                          <th className="py-2.5 px-3 font-medium text-right">Vento / Raj.</th>
                          <th className="py-2.5 px-3 font-medium text-right">Umidade</th>
                          <th className="py-2.5 pl-3 font-medium text-right">Pressão</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] font-mono">
                        {boletimOficial.map((row) => (
                          <tr key={`${row.data_iso}-${row.turno}`} className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/60 transition-colors">
                            <td className="py-2.5 pr-3 align-top text-slate-600 dark:text-[#E5E5E5]/80 whitespace-nowrap">{formatDateBr(row.data_iso)}</td>
                            <td className="py-2.5 px-3 align-top font-sans font-medium text-[#14213D] dark:text-white whitespace-nowrap">{row.turno}</td>
                            <td className="py-2.5 px-3 align-top text-right tabular-nums whitespace-nowrap">{row.temp_min}–{row.temp_max}°</td>
                            <td className="py-2.5 px-3 align-top text-right text-[#FF8244] font-semibold tabular-nums whitespace-nowrap">
                              {row.chuva_media.toFixed(1)} mm ({row.chuva_prob ?? 0}%)
                            </td>
                            <td className="py-2.5 px-3 align-top text-right tabular-nums whitespace-nowrap">{row.vento_dir} {row.vento_vel_media}/{row.rajada_max}</td>
                            <td className="py-2.5 px-3 align-top text-right tabular-nums whitespace-nowrap">{row.umid_min}–{row.umid_max}%</td>
                            <td className="py-2.5 pl-3 align-top text-right tabular-nums whitespace-nowrap">{row.pressao_hpa} hPa</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    </div>
                  </div>
                )}


              </section>
            )}

            {showSub('meteogramas') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                      Meteogramas Numéricos Oficiais (CPTEC / INMET)
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                      Séries temporais e modelagem numérica de alta resolução para Rio das Ostras (CPTEC 3866 / INMET 3304524).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg">
                    {[
                      { id: 'cptec', label: 'Meteograma CPTEC (3866)' },
                      { id: 'inmet', label: 'Meteograma INMET (COSMO)' },
                      { id: 'wwatch', label: 'WaveWatch III Ondas' },
                      { id: 'carta_inmet', label: 'Carta Sinótica INMET' },
                    ].map((m) => (
                      <button
                        key={m.id}
                        onClick={() => setMeteoView(m.id as 'cptec' | 'inmet' | 'wwatch' | 'carta_inmet')}
                        className={`px-3 py-1 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                          meteoView === m.id
                            ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] font-semibold'
                            : 'text-slate-600 dark:text-[#E5E5E5]/75 hover:text-[#14213D] dark:hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                </div>

                {meteoView === 'cptec' && (
                  <div className="space-y-4">
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800/60">
                            CPTEC / INPE WRF · Município 3866
                          </span>
                          <span className="text-xs font-semibold text-[#14213D] dark:text-white">
                            Rio das Ostras - RJ
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 mt-1">
                          Meteograma numérico oficial de alta resolução horária. Evolução temporal de chuva acumulada e convectiva, temperatura do ar a 2m, ponto de orvalho, vento a 10m com rajadas, pressão ao nível do mar e cobertura de nuvens.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <a
                          href={`${SITE_BASE}/img/cptec/meteograma_cptec_3866.png`}
                          download="meteograma_cptec_3866_rio_das_ostras.png"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:bg-slate-50 dark:hover:bg-[#1f2f4e] transition-colors"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" /> Baixar Imagem
                        </a>
                        <a
                          href="https://previsaonumerica.cptec.inpe.br/meteograma/3866"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity"
                        >
                          Portal CPTEC <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    <div className="relative rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white p-3 flex flex-col items-center justify-center overflow-hidden">
                      <a
                        href={`${SITE_BASE}/img/cptec/meteograma_cptec_3866.png`}
                        target="_blank"
                        rel="noreferrer"
                        title="Clique para abrir em alta resolução"
                        className="block w-full text-center group cursor-zoom-in"
                      >
                        <img
                          src={`${SITE_BASE}/img/cptec/meteograma_cptec_3866.png`}
                          alt="Meteograma Numérico Oficial CPTEC/INPE - Rio das Ostras (3866)"
                          referrerPolicy="no-referrer"
                          className="w-full max-h-[800px] object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]"
                        />
                      </a>
                      <div className="w-full pt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-2">
                        <span>Fonte: CPTEC / INPE (Modelo Numérico WRF Alta Resolução · ID 3866)</span>
                        <span className="italic">Clique na imagem para abrir em resolução cheia</span>
                      </div>
                    </div>
                  </div>
                )}

                {meteoView === 'cptec' && (() => {
                  const cptecInfo = (boletimMeta as any)?.analise_precipitacao_multifonte?.cptec_wrf_prob_info;
                  const nowc = cptecInfo?.probabilistico_nowcast;
                  const ext = cptecInfo?.extremos_multimodel;
                  if (!nowc && !ext) return null;
                  const extCards = [
                    { titulo: 'Chuva Intensa 24h (Nowcast)', img: nowc?.chuva_intensa?.['24h']?.imagem_local || 'img/cptec/mapa_prev_prob_24h_chuvaintensa.png', val: nowc?.chuva_intensa?.['24h']?.rotulo || '--' },
                    { titulo: 'Chuva Intensa 48h (Nowcast)', img: nowc?.chuva_intensa?.['48h']?.imagem_local || 'img/cptec/mapa_prev_prob_48h_chuvaintensa.png', val: nowc?.chuva_intensa?.['48h']?.rotulo || '--' },
                    { titulo: 'Tempo Severo 24h (Nowcast)', img: nowc?.tempo_severo?.['24h']?.imagem_local || 'img/cptec/mapa_prev_prob_24h_temposevero.png', val: nowc?.tempo_severo?.['24h']?.rotulo || '--' },
                    { titulo: 'Acumulado >= 50mm (7 dias)', img: ext?.mapas_locais?.prob_acum_50mm_7d_pct || 'img/cptec/mapa_prob_acum_p50.png', val: ext?.prob_acum_50mm_7d_pct !== undefined && ext?.prob_acum_50mm_7d_pct !== null ? `${ext.prob_acum_50mm_7d_pct}% em R. Ostras` : '--' },
                  ];
                  return (
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                            CPTEC/INPE — Previsão Probabilística (Nowcasting) &amp; Extremos Multimodel
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            7d ≥50mm: {ext?.prob_acum_50mm_7d_pct ?? '--'}% · Onda de Calor: {ext?.prob_onda_calor_pct ?? '--'}% · Frio Exc. 24h: {ext?.prob_frio_excessivo_24h_pct ?? '--'}% · UR ≤15%: {ext?.prob_ur_menor_15_5d_pct ?? '--'}%
                          </div>
                        </div>
                        <a
                          href="https://www.cptec.inpe.br/"
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] font-mono text-[#14213D] dark:text-[#FF8244] hover:underline inline-flex items-center gap-1"
                        >
                          CPTEC Probabilística <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>
                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        {extCards.map((card) => (
                          <div key={card.titulo} className="rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] p-2 space-y-1.5">
                            <div className="text-[10px] font-semibold text-[#14213D] dark:text-white truncate">{card.titulo}</div>
                            <div className="text-[10px] font-mono text-[#FF8244] font-semibold">{card.val}</div>
                            <a href={`${SITE_BASE}/${card.img}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-[#E5E5E5] dark:border-[#233354] cursor-zoom-in">
                              <img src={`${SITE_BASE}/${card.img}`} alt={card.titulo} loading="lazy" className="w-full h-36 object-contain bg-white" />
                            </a>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}

                {meteoView === 'inmet' && (
                  <div className="space-y-4">
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                            INMET COSMO 7x7km · Município 3304524
                          </span>
                          <span className="text-xs font-semibold text-[#14213D] dark:text-white">
                            Rio das Ostras - RJ
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 mt-1">
                          Meteograma numérico oficial INMET gerado pelo modelo regional COSMO rodada 12 UTC. Evolução temporal de chuva, temperatura do ar a 2m, ponto de orvalho, vento a 10m, pressão atmosférica e nebulosidade.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <a
                          href={`${SITE_BASE}/img/meteograma_inmet.png`}
                          download="meteograma_inmet_3304524_rio_das_ostras.png"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:bg-slate-50 dark:hover:bg-[#1f2f4e] transition-colors"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" /> Baixar Imagem
                        </a>
                        <a
                          href="https://meteograma.inmet.gov.br/3304524/dinamico"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity"
                        >
                          Portal Dinâmico INMET <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    <div className="relative rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white p-3 flex flex-col items-center justify-center overflow-hidden">
                      <a
                        href={`${SITE_BASE}/img/meteograma_inmet.png`}
                        target="_blank"
                        rel="noreferrer"
                        title="Clique para abrir em alta resolução"
                        className="block w-full text-center group cursor-zoom-in"
                      >
                        <img
                          src={`${SITE_BASE}/img/meteograma_inmet.png`}
                          alt="Meteograma Numérico Oficial INMET COSMO - Rio das Ostras (3304524)"
                          referrerPolicy="no-referrer"
                          className="w-full max-h-[800px] object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]"
                        />
                      </a>
                      <div className="w-full pt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-2">
                        <span>Fonte: Instituto Nacional de Meteorologia (INMET · Modelo Regional COSMO)</span>
                        <span className="italic">Clique na imagem para abrir em resolução cheia</span>
                      </div>
                    </div>
                  </div>
                )}

                {meteoView === 'carta_inmet' && (() => {
                  const cartasList = marinhaAvisos?.cartas_sinoticas || [];
                  const carta0 = cartasList[0];
                  const carta1 = cartasList[1];
                  const imgSrc0 = carta0?.imagem_local
                    ? `${SITE_BASE}/${carta0.imagem_local}`
                    : `${SITE_BASE}/img/marinha/carta_sinotica_1.png`;
                  return (
                    <div className="space-y-4">
                      <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col md:flex-row md:items-center justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                              INMET · Análise Sinótica ({carta0?.horario || '00HMG / 12HMG'})
                            </span>
                            {carta0?.analise?.responsavel && (
                              <span className="text-xs font-semibold text-[#14213D] dark:text-white">
                                Meteorologista: {carta0.analise.responsavel}
                              </span>
                            )}
                            {cartasStale && (
                              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/35">
                                ⚠ Em cache ({cartasFreshness.ageLabel})
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 mt-1">
                            {carta0?.analise?.resumo_tecnico || 'Carta sinótica oficial de pressão ao nível do mar, frentes frias, cavados e centros de alta/baixa pressão (rodadas 00 UTC e 12 UTC).'}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 flex-shrink-0">
                          <a
                            href={imgSrc0}
                            download={carta0?.arquivo || 'carta_sinotica_inmet.png'}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:bg-slate-50 dark:hover:bg-[#1f2f4e] transition-colors"
                          >
                            <ArrowDownToLine className="w-3.5 h-3.5" /> Baixar Carta
                          </a>
                          <a
                            href="https://tempo.inmet.gov.br/AnaliseSituacaoAtual"
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity"
                          >
                            Portal INMET <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        </div>
                      </div>

                      <div className="relative rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white p-3 flex flex-col items-center justify-center overflow-hidden">
                        <a
                          href={imgSrc0}
                          target="_blank"
                          rel="noreferrer"
                          title="Clique para abrir em alta resolução"
                          className="block w-full text-center group cursor-zoom-in"
                        >
                          <img
                            src={imgSrc0}
                            alt={`Carta Sinótica Oficial INMET ${carta0?.data_carta || ''} ${carta0?.horario || ''}`}
                            referrerPolicy="no-referrer"
                            className="w-full max-h-[820px] object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]"
                          />
                        </a>
                        <div className="w-full pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-2">
                          <span>Fonte: Instituto Nacional de Meteorologia (INMET · AnaliseSituacaoAtual)</span>
                          <span className="italic">Clique na imagem para abrir em resolução cheia</span>
                        </div>
                      </div>

                      {(carta0?.analise?.descricao_oficial || carta1?.imagem_local) && (
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                          {carta0?.analise?.descricao_oficial && (
                            <div className={`${carta1?.imagem_local ? 'lg:col-span-2' : 'lg:col-span-3'} p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2`}>
                              <div className="text-xs font-semibold text-[#14213D] dark:text-white">
                                Análise Sinótica Oficial — {carta0.data_carta} {carta0.horario} ({carta0.analise.responsavel || 'INMET'})
                              </div>
                              <p className="text-xs leading-relaxed text-justify text-slate-600 dark:text-[#E5E5E5]/85">
                                {carta0.analise.descricao_oficial}
                              </p>
                            </div>
                          )}
                          {carta1?.imagem_local && (
                            <div className="p-3 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                              <div className="flex items-center justify-between text-[11px] font-mono">
                                <span className="font-semibold text-[#14213D] dark:text-white">Ciclo Anterior: {carta1.horario}</span>
                                <span className="text-slate-500 dark:text-slate-400">{carta1.analise?.responsavel || 'INMET'}</span>
                              </div>
                              <a href={`${SITE_BASE}/${carta1.imagem_local}`} target="_blank" rel="noreferrer" className="block overflow-hidden rounded border border-[#E5E5E5] dark:border-[#233354] bg-white cursor-zoom-in">
                                <img
                                  src={`${SITE_BASE}/${carta1.imagem_local}`}
                                  alt={`Carta Sinótica Anterior INMET ${carta1.data_carta || ''} ${carta1.horario}`}
                                  loading="lazy"
                                  className="w-full h-56 object-contain bg-white"
                                />
                              </a>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {meteoView === 'wwatch' && (
                  <div className="space-y-4">
                    <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-[#F7F8FA] dark:bg-[#14213D] text-[#14213D] dark:text-[#FF8244] border border-[#E5E5E5] dark:border-[#233354]">
                            CPTEC / INPE WaveWatch III
                          </span>
                          <span className="text-xs font-semibold text-[#14213D] dark:text-white">
                            Modelagem Oceânica · Região Sudeste
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/80 mt-1">
                          Carta de modelagem marítima de altura significativa de onda (em metros) e vetores de direção do vento costeiro na Região Sudeste e bacia de Campos.
                        </p>
                      </div>
                      <div className="flex items-center gap-2 flex-shrink-0">
                        <a
                          href={`${SITE_BASE}/img/cptec/wwatch_alt_onda_sud_000h.png`}
                          download="wavewatch3_sudeste_rio_das_ostras.png"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-[#14213D] dark:text-white hover:bg-slate-50 dark:hover:bg-[#1f2f4e] transition-colors"
                        >
                          <ArrowDownToLine className="w-3.5 h-3.5" /> Baixar Carta
                        </a>
                        <a
                          href="https://previsaonumerica.cptec.inpe.br/"
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity"
                        >
                          Portal WaveWatch <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    </div>

                    <div className="relative rounded-xl border border-[#E5E5E5] dark:border-[#233354] bg-white p-3 flex flex-col items-center justify-center overflow-hidden">
                      <a
                        href={`${SITE_BASE}/img/cptec/wwatch_alt_onda_sud_000h.png`}
                        target="_blank"
                        rel="noreferrer"
                        title="Clique para abrir em alta resolução"
                        className="block w-full text-center group cursor-zoom-in"
                      >
                        <img
                          src={`${SITE_BASE}/img/cptec/wwatch_alt_onda_sud_000h.png`}
                          alt="Modelo WaveWatch III Altura Significativa de Onda CPTEC Sudeste"
                          referrerPolicy="no-referrer"
                          className="w-full max-h-[750px] object-contain mx-auto rounded transition-transform group-hover:scale-[1.01]"
                        />
                      </a>
                      <div className="w-full pt-2 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-slate-800 mt-2">
                        <span>Fonte: CPTEC / INPE (WaveWatch III Oceânico)</span>
                        <span className="italic">Clique na imagem para abrir em resolução cheia</span>
                      </div>
                    </div>
                  </div>
                )}
              </section>
            )}

            {showSub('telefones') && (
              <section className="space-y-6">
                <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-4">
                  <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                      Telefones Úteis & Pronta Resposta — Central de Emergências
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                      Atendimento 24 horas gratuito para ocorrências em Rio das Ostras.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {CENTRAL_EMERGENCIAS.map((item) => (
                      <div
                        key={item.telefone}
                        className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-sm font-medium text-[#14213D] dark:text-white">{item.orgao}</div>
                          <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/70">{item.detalhe}</div>
                        </div>
                        <a
                          href={`tel:${item.telefone}`}
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] font-mono text-sm font-semibold text-[#14213D] dark:text-white transition-colors"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#FF8244]" />
                          {item.telefone}
                        </a>
                      </div>
                    ))}
                  </div>
                </div>

                {boletimMeta?.fontes_oficiais_consultadas && boletimMeta.fontes_oficiais_consultadas.length > 0 && (
                  <div className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-4">
                    <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                      <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white">
                        Fontes Oficiais Consultadas ({boletimMeta.fontes_oficiais_consultadas.length} Portais & APIs)
                      </h3>
                      <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                        Acesso direto aos órgãos públicos e sistemas de telemetria integrados ao portal
                      </p>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      {boletimMeta.fontes_oficiais_consultadas.map((f) => (
                        <a
                          key={f.nome}
                          href={f.url}
                          target="_blank"
                          rel="noreferrer"
                          className="p-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] transition-colors flex flex-col justify-between gap-1.5"
                        >
                          <div className="font-semibold text-[#14213D] dark:text-white leading-snug">{f.nome}</div>
                          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
                            <span>{f.tipo}</span>
                            <ExternalLink className="w-3 h-3 text-[#FF8244] shrink-0" />
                          </div>
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}
          </div>
        )}

        {/* ================= ABA: IMAGENS DIÁRIAS 6K ================= */}
        {activeTab === 'imagens' && (
          <DailyImagesSection
            data={imagensDiarias}
            subSection={subSection}
            onSelectSub={(s) => setSubForTab('imagens', s)}
            onSync={() => fetchAll(false)}
            syncing={syncing}
          />
        )}

        {/* ================= ABA 7: PANORAMA DO CLIMA ================= */}
        {activeTab === 'panorama' && (
          <div className="space-y-8">
            <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-6">
              <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354] flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-[#FF8244] animate-pulse"></span>
                    Consolidado Oficial da Rede Pluviométrica · Personalizável
                  </div>
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#14213D] dark:text-white mt-1">
                    Panorama do Clima — {panoramaData?.labelPeriodo || 'Período Selecionado'}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                    Gere métricas, gráficos e retrospectivas oficiais para qualquer mês, semana ou dias agrupados · {pageFreshness.text}
                  </p>
                  <p className="mt-2 text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2">
                    <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                    no recorte selecionado ({panoramaData?.labelPeriodo || activePanoramaMonth.label}), o portal soma automaticamente chuva média, extremos de vento, dias chuvosos e exportações para redes sociais.
                  </p>
                </div>
              </div>

              {/* BARRA DE SELEÇÃO: MÊS E DIA */}
              <div className="p-4 sm:p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {/* OPÇÃO 1: ESCOLHA O MÊS */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold text-[#14213D] dark:text-white flex items-center gap-1.5">
                      <Calendar className="w-4 h-4 text-[#FF8244]" />
                      <span>Escolha o Mês:</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {availablePanoramaMonths.map((mItem) => {
                        const isActiveM = panoramaStart.startsWith(mItem.ym);
                        return (
                          <button
                            key={mItem.ym}
                            type="button"
                            onClick={() => {
                              setPanoramaPreset('custom');
                              setPanoramaStart(mItem.minIso);
                              setPanoramaEnd(mItem.maxIso);
                            }}
                            className={`py-2 px-3 text-xs font-semibold rounded-lg border transition cursor-pointer text-center ${
                              isActiveM
                                ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] border-[#14213D] dark:border-[#FF8244] shadow-xs'
                                : 'bg-white dark:bg-[#14213D] text-slate-700 dark:text-[#E5E5E5] border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                            }`}
                          >
                            {mItem.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* OPÇÃO 2: ESCOLHA O DIA OU PERÍODO */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-semibold text-[#14213D] dark:text-white">
                      <div className="flex items-center gap-1.5">
                        <CalendarClock className="w-4 h-4 text-[#FF8244]" />
                        <span>Escolha o Dia ou Período:</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPanoramaPreset('custom');
                          setPanoramaStart(activePanoramaMonth.minIso);
                          setPanoramaEnd(activePanoramaMonth.maxIso);
                        }}
                        className="text-[11px] font-medium text-[#14213D] dark:text-[#FF8244] hover:underline cursor-pointer"
                      >
                        Mês Completo
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 whitespace-nowrap">De:</span>
                        <input
                          type="date"
                          value={panoramaStart}
                          min={activePanoramaMonth.minIso}
                          max={activePanoramaMonth.maxIso}
                          onChange={(e) => {
                            setPanoramaPreset('custom');
                            setPanoramaStart(e.target.value);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white font-mono cursor-pointer"
                        />
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 whitespace-nowrap">Até:</span>
                        <input
                          type="date"
                          value={panoramaEnd}
                          min={activePanoramaMonth.minIso}
                          max={activePanoramaMonth.maxIso}
                          onChange={(e) => {
                            setPanoramaPreset('custom');
                            setPanoramaEnd(e.target.value);
                          }}
                          className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-white font-mono cursor-pointer"
                        />
                      </div>
                    </div>
                  </div>
                </div>

                {/* BOTÕES DE CADA DIA DO MÊS ATIVO */}
                <div className="pt-3 border-t border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                    <span>Clique em um dia de {activePanoramaMonth.name}:</span>
                    <span className="font-mono text-slate-600 dark:text-[#E5E5E5]/80">
                      Período ativo: {panoramaStart.slice(8, 10)}/{panoramaStart.slice(5, 7)} a {panoramaEnd.slice(8, 10)}/{panoramaEnd.slice(5, 7)}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    {Array.from({ length: activePanoramaMonth.dayCount }, (_, i) => i + 1).map((diaNum) => {
                      const monthPrefix = activePanoramaMonth.ym;
                      const dStr = `${monthPrefix}-${String(diaNum).padStart(2, '0')}`;
                      const isSingle = panoramaStart === dStr && panoramaEnd === dStr;
                      const isInRange = dStr >= panoramaStart && dStr <= panoramaEnd;
                      return (
                        <button
                          key={diaNum}
                          type="button"
                          onClick={() => {
                            setPanoramaPreset('custom');
                            setPanoramaStart(dStr);
                            setPanoramaEnd(dStr);
                          }}
                          title={`Ver dados do dia ${diaNum}/${monthPrefix.slice(5)}/${monthPrefix.slice(0, 4)}`}
                          className={`w-7 h-7 text-xs font-mono font-semibold rounded-md transition cursor-pointer flex items-center justify-center ${
                            isSingle
                              ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#0B1324] shadow-xs'
                              : isInRange
                              ? 'bg-[#FF8244]/25 text-[#14213D] dark:text-[#FF8244] border border-[#FF8244]/50 font-bold'
                              : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/70 border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                          }`}
                        >
                          {diaNum}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* OS 4 GRANDES NÚMEROS DO PERÍODO SELECIONADO */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65">Média Municipal Acumulada</div>
                    <div className="font-mono text-3xl sm:text-4xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
                      {panoramaData ? `${panoramaData.mediaMunicipal.toFixed(1)} mm` : '--'}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    Média ponderada da rede pluviométrica
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65">Dias com Chuva no Período</div>
                    <div className="font-mono text-3xl sm:text-4xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
                      {panoramaData ? `${panoramaData.diasComChuva} / ${panoramaData.totalDias}` : '--'}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {panoramaData
                      ? `${((panoramaData.diasComChuva / panoramaData.totalDias) * 100).toFixed(0)}% dos dias com precipitação`
                      : '--'}
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65">Maior Estação do Período</div>
                    <div className="font-mono text-3xl sm:text-4xl font-semibold text-[#FF8244] mt-2 tabular-nums">
                      {panoramaData ? `${panoramaData.maiorEstacaoChuva.toFixed(1)} mm` : '--'}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800 truncate" title={panoramaData?.maiorEstacaoNome}>
                    {panoramaData?.maiorEstacaoNome || '--'}
                  </div>
                </div>

                <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-between">
                  <div>
                    <div className="text-xs text-slate-500 dark:text-[#E5E5E5]/65">Rajada Máx & Térmica</div>
                    <div className="font-mono text-xl sm:text-2xl font-semibold text-[#14213D] dark:text-white mt-2 tabular-nums">
                      {panoramaData && panoramaData.maxGust > 0 ? `${panoramaData.maxGust} km/h` : 'Risco Baixo'}
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/70 mt-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    {panoramaData && panoramaData.maxGust > 0
                      ? `${classifyWindPlancon(null, panoramaData.maxGust).gustTitulo} (${classifyWindPlancon(null, panoramaData.maxGust).riscoLabel}) · `
                      : ''}
                    {panoramaData && panoramaData.minTemp !== null
                      ? `${panoramaData.minTemp}°C a ${panoramaData.maxTemp}°C`
                      : 'Amplitude térmica normal'}
                  </div>
                </div>
              </div>

              {/* RANKING PLUVIOMÉTRICO DAS ESTAÇÕES NO PERÍODO */}
              {panoramaData && panoramaData.rankingEstacoes.length > 0 && (
                <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-[#14213D] dark:text-white">
                    <span>Ranking Pluviométrico por Estação ({panoramaData.labelPeriodo})</span>
                    <div className="flex items-center gap-3">
                      <span className="text-[11px] font-mono font-normal text-slate-500 dark:text-[#E5E5E5]/70">
                        {panoramaData.rankingEstacoes.length}{' '}
                        {panoramaData.rankingEstacoes.length === 1 ? 'estação monitorada' : 'estações monitoradas'}
                      </span>
                      <button
                        type="button"
                        disabled={exportingPanoramaMode !== null}
                        onClick={handleDownloadPanoramaRanking}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                        title="Baixar imagem fiel deste painel em resolução 4K Ultra HD (.PNG)"
                      >
                        <ArrowDownToLine className="w-3.5 h-3.5" />
                        {exportingPanoramaMode === 'ranking' ? 'Gerando 4K...' : 'Baixar Imagem 4K (.PNG)'}
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {panoramaData.rankingEstacoes.map((st, idx) => {
                      const maxRain = Math.max(0.1, panoramaData.maiorEstacaoChuva);
                      const pct = Math.min(100, Math.round((st.chuva_mm / maxRain) * 100));
                      return (
                        <div
                          key={st.code}
                          className="p-3 rounded-lg bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] flex flex-col justify-start gap-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-[#14213D] dark:text-white truncate">
                              <span className="font-bold text-[#FF8244] mr-1.5">{idx + 1}º</span>
                              {st.nome}
                            </span>
                            <span className="font-mono text-xs font-bold text-[#14213D] dark:text-[#FF8244] shrink-0">
                              {st.chuva_mm.toFixed(1)} mm
                            </span>
                          </div>
                          <div className="w-full bg-slate-100 dark:bg-slate-800 rounded-full h-1.5 overflow-hidden">
                            <div
                              className="bg-[#FF8244] h-1.5 rounded-full transition-all duration-500"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="pt-1.5 mt-0.5 border-t border-slate-100 dark:border-[#233354]/70 space-y-1 text-[10.5px]">
                            <div className="text-slate-600 dark:text-[#E5E5E5]/75 flex items-center justify-between gap-2">
                              <span>Dia mais chuvoso:</span>
                              <span className="font-mono font-semibold text-[#14213D] dark:text-white">
                                {st.dia_mais_chuvoso_mm > 0 && st.dia_mais_chuvoso_label
                                  ? `${st.dia_mais_chuvoso_label} (${st.dia_mais_chuvoso_mm.toFixed(1)} mm)`
                                  : 'Sem chuva'}
                              </span>
                            </div>
                            <div className="text-slate-600 dark:text-[#E5E5E5]/75 flex items-center justify-between gap-2">
                              <span>Dias com chuva:</span>
                              <span className="font-mono font-semibold text-[#14213D] dark:text-[#FF8244]">
                                {st.dias_chuva} de {panoramaData.totalDias} {panoramaData.totalDias === 1 ? 'dia' : 'dias'}
                              </span>
                            </div>
                            {st.rajada_max_kmh > 0 && (
                              <div className="text-slate-500 dark:text-[#E5E5E5]/60 flex items-center justify-between gap-2">
                                <span>Rajada máxima:</span>
                                <span className="font-mono font-medium">{st.rajada_max_kmh.toFixed(1)} km/h</span>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* ================= SUB-ABA: VÍDEO REELS ================= */}
            {subSection === 'video' && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 flex flex-col items-center space-y-6">
                <div className="text-center max-w-lg">
                  <h2 className="font-display text-xl font-semibold text-[#14213D] dark:text-white">
                    Vídeo Reels Master (9:16) • {panoramaData?.labelPeriodo}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
                    {`Renderização Full HD (H.264 High · 40s) para Reels/Stories gerado com os dados de ${panoramaData?.labelPeriodo}.`}
                  </p>
                </div>

                <div className="w-full max-w-[340px] rounded-2xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#0B1324] aspect-[9/16] shadow-xl relative flex flex-col justify-between p-6 text-white select-none">
                    {/* Header */}
                    <div className="flex items-center justify-between">
                      <span className="px-2.5 py-1 rounded-full bg-[#FF8244]/20 text-[#FF8244] border border-[#FF8244]/40 font-mono text-[10px] font-bold uppercase tracking-wider">
                        RETROSPECTIVA
                      </span>
                      <span className="text-[11px] font-mono text-slate-300">@tempoemriodasostras</span>
                    </div>

                    {/* Dynamic Slide Content */}
                    <div className="space-y-4 my-auto">
                      <div>
                        <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider">PANORAMA DO CLIMA</div>
                        <h3 className="text-xl font-black text-white leading-tight mt-1">{panoramaData?.labelPeriodo}</h3>
                      </div>

                      <div className="p-4 rounded-xl bg-white/10 backdrop-blur-md border border-white/15 space-y-1">
                        <div className="text-[10px] uppercase font-mono text-[#FF8244] font-bold tracking-wider">Volume Total Máximo</div>
                        <div className="text-3xl font-black text-white font-mono">{panoramaData?.maiorEstacaoChuva} mm</div>
                        <div className="text-xs font-medium text-slate-200">{panoramaData?.maiorEstacaoNome}</div>
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-center">
                        <div className="p-3 rounded-lg bg-white/5 border border-white/10">
                          <div className="text-[10px] text-slate-300">Média Municipal</div>
                          <div className="text-lg font-bold font-mono text-white mt-0.5">{panoramaData?.mediaMunicipal} mm</div>
                        </div>
                        <div className="p-3 rounded-lg bg-white/5 border border-white/10">
                          <div className="text-[10px] text-slate-300">Dias com Chuva</div>
                          <div className="text-lg font-bold font-mono text-emerald-400 mt-0.5">
                            {panoramaData?.diasComChuva} / {panoramaData?.totalDias}
                          </div>
                        </div>
                      </div>

                      {panoramaData && panoramaData.maxGust > 0 && (
                        <div className="p-2.5 rounded-lg bg-white/5 border border-white/10 text-center">
                          <div className="text-[10px] text-slate-300">Rajada Máxima</div>
                          <div className="text-sm font-bold text-[#FF8244] font-mono">{panoramaData.gustInfo}</div>
                        </div>
                      )}
                    </div>

                    {/* Footer Controls */}
                    <div className="space-y-2 pt-2 border-t border-white/10">
                      <div className="flex items-center justify-between text-xs">
                        <button
                          onClick={() => setPanoramaVideoPlaying(!panoramaVideoPlaying)}
                          className="px-3 py-1 rounded-md bg-[#FF8244] text-[#000000] font-bold text-xs cursor-pointer hover:opacity-90"
                        >
                          {panoramaVideoPlaying ? 'Pausar Reels' : 'Reproduzir Reels (Auto)'}
                        </button>
                        <span className="text-[11px] font-mono text-slate-400">9:16 Full HD · 40s</span>
                      </div>
                    </div>
                  </div>

                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={!panoramaData || exportingPanoramaMode !== null}
                    onClick={handleDownloadPanoramaVideo}
                    className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                  >
                    <ArrowDownToLine className="w-4 h-4" />
                    {exportingPanoramaMode === 'video'
                      ? `Gerando Vídeo Reels${panoramaExportProgress ? ` (${panoramaExportProgress})` : '...'}`
                      : 'Baixar Vídeo Reels (9:16)'}
                  </button>

                  <button
                    type="button"
                    disabled={!panoramaData || exportingPanoramaMode !== null}
                    onClick={() => handleDownloadPanoramaSlide('stories')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244]" />
                    Baixar Capa (9:16 Ultra HD)
                  </button>

                  <button
                    type="button"
                    onClick={handleCopyCaption}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer"
                  >
                    {copiedCaption ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                    {copiedCaption ? 'Copiado!' : 'Copiar Dados'}
                  </button>
                </div>
              </section>
            )}

            {/* ================= SUB-ABA: CARROSSEL FEED & STORIES ================= */}
            {(subSection === 'feed' || subSection === 'stories') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                      {subSection === 'feed' ? 'Carrossel Feed (4:5)' : 'Stories / Reels (9:16)'} · Lâmina {panoramaSlideIdx + 1} de {PANORAMA_SLIDES.length}
                    </div>
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white mt-0.5">
                      {PANORAMA_SLIDES[panoramaSlideIdx].title}
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setPanoramaSlideIdx((i) => (i - 1 + PANORAMA_SLIDES.length) % PANORAMA_SLIDES.length)}
                      className="p-2 rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] cursor-pointer transition-colors"
                      aria-label="Lâmina anterior"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <span className="text-xs font-mono font-medium text-slate-600 dark:text-[#E5E5E5]/80 px-2">
                      {panoramaSlideIdx + 1} / {PANORAMA_SLIDES.length}
                    </span>
                    <button
                      onClick={() => setPanoramaSlideIdx((i) => (i + 1) % PANORAMA_SLIDES.length)}
                      className="p-2 rounded-lg border border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244] cursor-pointer transition-colors"
                      aria-label="Próxima lâmina"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={!panoramaData || exportingPanoramaMode !== null}
                      onClick={() => handleDownloadPanoramaSlide(subSection === 'feed' ? 'feed' : 'stories')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                      {exportingPanoramaMode === 'slide' ? 'Gerando...' : 'Baixar Lâmina PNG'}
                    </button>

                    <button
                      type="button"
                      disabled={!panoramaData || exportingPanoramaMode !== null}
                      onClick={() => handleDownloadAllPanoramaSlides(subSection === 'feed' ? 'feed' : 'stories')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5 text-[#FF8244]" />
                      {exportingPanoramaMode === 'all'
                        ? `Baixando (${panoramaExportProgress})...`
                        : 'Baixar Todas (6 PNGs)'}
                    </button>

                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer"
                    >
                      {copiedCaption ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCaption ? 'Copiado!' : 'Copiar Texto'}
                    </button>
                  </div>
                </div>

                {/* VISUALIZAÇÃO UNIFICADA DAS LÂMINAS DINÂMICAS */}
                <div className="w-full flex justify-center">
                    <div
                      className={`w-full ${
                        subSection === 'feed' ? 'max-w-[480px] aspect-[4/5]' : 'max-w-[360px] aspect-[9/16]'
                      } rounded-2xl border border-[#E5E5E5] dark:border-[#233354] bg-[#0B1324] text-white p-6 sm:p-8 flex flex-col justify-between shadow-2xl relative select-none`}
                    >
                      {/* Top Bar da Lâmina */}
                      <div className="flex items-center justify-between pb-3 border-b border-white/10">
                        <span className="px-2.5 py-0.5 rounded-full bg-[#FF8244]/20 text-[#FF8244] border border-[#FF8244]/40 font-mono text-[10px] font-bold uppercase tracking-wider">
                          RETROSPECTIVA OFICIAL
                        </span>
                        <span className="text-[11px] font-mono text-slate-300">@tempoemriodasostras</span>
                      </div>

                      {/* Conteúdo Dinâmico por Índice de Lâmina */}
                      {panoramaSlideIdx === 0 && (
                        <div className="space-y-4 my-auto">
                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              PANORAMA DO CLIMA
                            </div>
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight mt-1">
                              {panoramaData?.labelPeriodo}
                            </h3>
                            <p className="text-xs text-slate-300 mt-1">Os 3 Grandes Números do Período em Rio das Ostras</p>
                          </div>

                          <div className="p-4 rounded-xl bg-white/10 backdrop-blur-md border border-white/15">
                            <div className="text-[10px] uppercase font-mono text-[#FF8244] font-bold tracking-wider">
                              Região Mais Chuvosa · Volume Máximo
                            </div>
                            <div className="text-3xl sm:text-4xl font-black text-white font-mono mt-1">
                              {panoramaData?.maiorEstacaoChuva} mm
                            </div>
                            <div className="text-xs font-semibold text-slate-200 mt-0.5">{panoramaData?.maiorEstacaoNome}</div>
                          </div>

                          <div className="grid grid-cols-2 gap-3">
                            <div className="p-3.5 rounded-xl bg-white/5 border border-white/10">
                              <div className="text-[10px] text-slate-300">Média Municipal</div>
                              <div className="text-xl sm:text-2xl font-bold font-mono text-white mt-1">
                                {panoramaData?.mediaMunicipal} mm
                              </div>
                            </div>
                            <div className="p-3.5 rounded-xl bg-white/5 border border-white/10">
                              <div className="text-[10px] text-slate-300">Dias com Chuva</div>
                              <div className="text-xl sm:text-2xl font-bold font-mono text-emerald-400 mt-1">
                                {panoramaData?.diasComChuva} / {panoramaData?.totalDias}
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {panoramaSlideIdx === 1 && (
                        <div className="space-y-4 my-auto">
                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              VOLUME DE CHUVA NO PERÍODO
                            </div>
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight mt-1">
                              {panoramaData?.mediaMunicipal} mm Acumulados
                            </h3>
                          </div>

                          <div className="p-4 rounded-xl bg-white/10 border border-white/15 space-y-2">
                            <div className="text-xs text-slate-300">Média ponderada municipal entre todas as estações</div>
                            <div className="text-sm text-white">
                              • <b>{panoramaData?.diasComChuva} dias com chuva</b> em {panoramaData?.totalDias} dias analisados (
                              {panoramaData ? ((panoramaData.diasComChuva / panoramaData.totalDias) * 100).toFixed(0) : 0}%).
                            </div>
                            <div className="text-sm text-white">
                              • Volume pico municipal: <b>{panoramaData?.maiorEstacaoChuva} mm</b> em {panoramaData?.maiorEstacaoNome}.
                            </div>
                            <div className="text-sm text-white">
                              • Taxa média diária: <b>{panoramaData ? (panoramaData.mediaMunicipal / panoramaData.totalDias).toFixed(1) : 0} mm/dia</b>.
                            </div>
                          </div>
                        </div>
                      )}

                      {panoramaSlideIdx === 2 && (
                        <div className="space-y-3 my-auto">
                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              RANKING POR ESTAÇÃO
                            </div>
                            <h3 className="text-lg sm:text-xl font-black text-white leading-tight mt-0.5">
                              Acumulado das Estações
                            </h3>
                          </div>

                          <div className="space-y-2">
                            {panoramaData?.rankingEstacoes.map((st, i) => {
                              const maxVal = Math.max(0.1, panoramaData?.maiorEstacaoChuva || 1);
                              const pct = Math.min(100, Math.round((st.chuva_mm / maxVal) * 100));
                              return (
                                <div key={st.code} className="p-2 rounded-lg bg-white/5 border border-white/10 space-y-1">
                                  <div className="flex items-center justify-between text-xs">
                                    <span className="font-semibold text-white truncate max-w-[200px]">
                                      <span className="text-[#FF8244] font-bold mr-1">{i + 1}º</span> {st.nome}
                                    </span>
                                    <span className="font-mono font-bold text-[#FF8244]">{st.chuva_mm.toFixed(1)} mm</span>
                                  </div>
                                  <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
                                    <div className="bg-[#FF8244] h-1.5 rounded-full" style={{ width: `${pct}%` }} />
                                  </div>
                                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-300">
                                    <span>
                                      {st.dia_mais_chuvoso_mm > 0 && st.dia_mais_chuvoso_label
                                        ? `+Chuvoso: ${st.dia_mais_chuvoso_label} (${st.dia_mais_chuvoso_mm.toFixed(1)} mm)`
                                        : 'Sem chuva no período'}
                                    </span>
                                    <span>
                                      {st.dias_chuva}/{panoramaData?.totalDias} dias
                                    </span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {panoramaSlideIdx === 3 && (
                        <div className="space-y-4 my-auto">
                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              VENTOS E EXTREMOS TÉRMICOS
                            </div>
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight mt-1">
                              Comportamento da Atmosfera
                            </h3>
                          </div>

                          <div className="p-4 rounded-xl bg-white/10 border border-white/15 space-y-1">
                            <div className="text-[10px] text-slate-300 font-mono uppercase">Rajada Máxima Observada</div>
                            <div className="text-2xl sm:text-3xl font-black text-[#FF8244] font-mono">
                              {panoramaData && panoramaData.maxGust > 0 ? `${panoramaData.maxGust} km/h` : 'Ventos Normais'}
                            </div>
                            <div className="text-xs text-white">{panoramaData?.gustInfo || 'Sem ocorrência de ventania severa'}</div>
                          </div>

                          <div className="p-4 rounded-xl bg-white/5 border border-white/10 space-y-1">
                            <div className="text-[10px] text-slate-300 font-mono uppercase">Extremos de Temperatura</div>
                            <div className="text-xl sm:text-2xl font-black text-white font-mono">
                              {panoramaData && panoramaData.minTemp !== null
                                ? `${panoramaData.minTemp}°C a ${panoramaData.maxTemp}°C`
                                : '--'}
                            </div>
                            <div className="text-xs text-slate-300">Amplitude térmica registrada no período selecionado</div>
                          </div>
                        </div>
                      )}

                      {panoramaSlideIdx === 4 && (
                        <div className="space-y-4 my-auto">
                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              SISTEMAS METEOROLÓGICOS
                            </div>
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight mt-1">
                              O Que Comandou o Tempo
                            </h3>
                          </div>

                          <div className="space-y-2">
                            {panoramaData && panoramaData.sistemas.length > 0 ? (
                              panoramaData.sistemas.map((sis, i) => (
                                <div key={i} className="p-3 rounded-lg bg-white/10 border border-white/15 flex items-center gap-2">
                                  <span className="w-2 h-2 rounded-full bg-[#FF8244]"></span>
                                  <span className="text-xs sm:text-sm font-semibold text-white">{sis}</span>
                                </div>
                              ))
                            ) : (
                              <div className="p-4 rounded-lg bg-white/5 text-xs text-slate-300">
                                Sistemas de circulação marítima pós-frontal e instabilidades locais típicas da costa norte fluminense.
                              </div>
                            )}
                          </div>
                        </div>
                      )}

                      {panoramaSlideIdx === 5 && (
                        <div className="space-y-4 my-auto text-center">
                          <div className="w-12 h-12 rounded-full bg-[#FF8244]/20 border border-[#FF8244]/40 flex items-center justify-center mx-auto text-[#FF8244]">
                            <Wind className="w-6 h-6" />
                          </div>

                          <div>
                            <div className="text-xs font-mono text-[#FF8244] uppercase tracking-wider font-bold">
                              ENCERRAMENTO OFICIAL
                            </div>
                            <h3 className="text-xl sm:text-2xl font-black text-white leading-tight mt-1">
                              TEMPO em Rio das Ostras
                            </h3>
                            <p className="text-xs text-slate-300 mt-1 max-w-xs mx-auto">
                              Portal integrado de monitoramento meteorológico, alerta hidrológico e orla marítima.
                            </p>
                          </div>

                          <div className="p-3 rounded-xl bg-white/5 border border-white/10 space-y-1 text-xs">
                            <div className="font-semibold text-white">Siga e Acompanhe:</div>
                            <div className="font-mono text-[#FF8244] text-sm">@tempoemriodasostras</div>
                          </div>
                        </div>
                      )}

                      {/* Bottom Bar da Lâmina */}
                      <div className="flex items-center justify-between pt-3 border-t border-white/10 text-[10px] text-slate-400 font-mono">
                        <span>Lâmina {panoramaSlideIdx + 1} de {PANORAMA_SLIDES.length}</span>
                        <span>Rede Pluviométrica de Rio das Ostras</span>
                      </div>
                    </div>
                  </div>
              </section>
            )}

            {/* ================= SUB-ABA: LEGENDA FORMATADA ================= */}
            {subSection === 'legenda' && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                      Legenda Formatada para Feed & Reels
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                      Texto oficial formatado para o período selecionado ({panoramaData?.labelPeriodo}).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!panoramaData}
                      onClick={handleDownloadPanoramaCaption}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                    >
                      <ArrowDownToLine className="w-3.5 h-3.5" />
                      Baixar Legenda (.TXT)
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyCaption}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#0B1324] text-[#14213D] dark:text-white hover:border-[#FF8244] transition-colors cursor-pointer"
                    >
                      {copiedCaption ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCaption ? 'Legenda Copiada!' : 'Copiar Legenda'}
                    </button>
                  </div>
                </div>

                <pre className="p-4 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs font-mono text-[#14213D] dark:text-[#E5E5E5] whitespace-pre-wrap leading-relaxed">
                  {panoramaCaption}
                </pre>
              </section>
            )}
          </div>
        )}

        {/* ================= ABA: GLOSSÁRIO ================= */}
        {activeTab === 'glossario' && (
          <div className="space-y-6">
            {showSub('siglas') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354] space-y-2">
                  <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-[#E5E5E5]/60">
                    Educação Climática · Defesa Civil · INMET · Marinha · INEA
                  </div>
                  <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                    <BookOpen className="w-6 h-6 text-[#FF8244] shrink-0" />
                    Glossário — Entenda as Siglas e Termos do Portal
                  </h1>
                  <p className="text-xs text-slate-700 dark:text-[#E5E5E5]/90 bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] rounded-lg px-3 py-2 leading-relaxed">
                    <strong className="text-[#C2410C] dark:text-[#FFA06B]">O que isso significa para você hoje:</strong>{' '}
                    sempre que aparecer uma sigla técnica nos alertas, boletins ou gráficos, consulte aqui o significado direto em português simples.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
                  {[
                    {
                      sigla: 'PLANCON',
                      titulo: 'Plano de Contingência Municipal',
                      desc: 'Manual oficial de ação da Defesa Civil de Rio das Ostras. Define níveis de risco de chuva, vento e rio para acionar equipes e alertar moradores.',
                    },
                    {
                      sigla: 'EHF',
                      titulo: 'Fator de Excesso de Calor',
                      desc: 'Índice do Ministério da Saúde que compara o calor dos últimos 3 dias com a média histórica. Indica se há onda de calor prejudicial à saúde.',
                    },
                    {
                      sigla: 'IC / NC1–NC5',
                      titulo: 'Índice de Calor & Níveis de Calor',
                      desc: 'Mede quanto o corpo sente de calor somando temperatura + umidade (Rothfusz/NOAA). Vai de NC1 (confortável) até NC5 (calor extremo).',
                    },
                    {
                      sigla: 'ZCAS',
                      titulo: 'Zona de Convergência do Atlântico Sul',
                      desc: 'Corredor persistente de nuvens carregadas que liga a Amazônia ao Sudeste por vários dias seguidos, causando chuva contínua e volumosa.',
                    },
                    {
                      sigla: 'ASAS',
                      titulo: 'Alta Subtropical do Atlântico Sul',
                      desc: 'Sistema de alta pressão sobre o oceano que, quando avança sobre o RJ, traz tempo firme, sol forte, ventos de nordeste e baixa chance de chuva.',
                    },
                    {
                      sigla: 'Cota & Calha',
                      titulo: 'Nível do Rio & Capacidade do Canal',
                      desc: 'Cota é a altura da água na régua do Rio Jundiá (em metros). Calha é o canal do rio: 100% da calha (2,84 m) significa que o rio atinge o nível de transbordo.',
                    },
                    {
                      sigla: 'Teto (P90)',
                      titulo: 'Cenário Máximo Isolado',
                      desc: 'Indica até quanto pode chover localmente em um núcleo forte de tempestade (90% dos modelos e cenários ficam abaixo desse valor).',
                    },
                    {
                      sigla: 'Swell',
                      titulo: 'Ondulação Oceânica Distante',
                      desc: 'Ondas geradas por sistemas distantes no oceano que viajam até a costa de Rio das Ostras e elevam o mar nas praias abertas (Costazul, Virgem, Mar do Norte).',
                    },
                    {
                      sigla: 'CONAMA 274/2000',
                      titulo: 'Critério de Balneabilidade',
                      desc: 'Resolução federal usada pelo INEA para testar água do mar (Enterococos) e classificar cada praia como Própria ou Imprópria para banho.',
                    },
                  ].map((item) => (
                    <div
                      key={item.sigla}
                      className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2"
                    >
                      <span className="inline-block px-2.5 py-0.5 rounded font-mono font-bold text-[11px] bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000]">
                        {item.sigla}
                      </span>
                      <div className="font-semibold text-sm text-[#14213D] dark:text-white leading-snug">
                        {item.titulo}
                      </div>
                      <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/85 leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {showSub('escalas') && (
              <section className="bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-6 sm:p-8 space-y-5">
                <div className="pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
                  <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white">
                    Escalas Práticas de Referência (Quando se Preocupar)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-0.5">
                    Referências diretas utilizadas no monitoramento de chuva, rajadas de vento e nível do Rio Jundiá.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                    <div className="font-semibold text-sm text-[#14213D] dark:text-white">Cotas do Rio Jundiá (INEA)</div>
                    <ul className="space-y-1.5 text-slate-600 dark:text-[#E5E5E5]/85 font-mono text-[11.5px]">
                      <li>• ≤ 1,50 m: Normal / Estável</li>
                      <li>• 1,51 a 1,98 m: Vigilância (sem risco imediato)</li>
                      <li>• 1,99 m: Cota de Atenção</li>
                      <li>• 2,27 m: Cota de Alerta</li>
                      <li>• 2,84 m: Transbordo (100% da calha)</li>
                    </ul>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                    <div className="font-semibold text-sm text-[#14213D] dark:text-white">Chuva &amp; Vento (PLANCON)</div>
                    <ul className="space-y-1.5 text-slate-600 dark:text-[#E5E5E5]/85 font-mono text-[11.5px]">
                      <li>• Chuva &lt; 20 mm/24h: Baixo impacto</li>
                      <li>• Chuva 20 a 69 mm/24h: Atenção (alagamentos pontuais)</li>
                      <li>• Chuva ≥ 70 mm/24h: Aviso / Alerta</li>
                      <li>• Rajadas ≤ 40 km/h: Risco baixo</li>
                      <li>• Rajadas ≥ 56 km/h: Vento alto / Risco de quedas</li>
                    </ul>
                  </div>
                  <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
                    <div className="font-semibold text-sm text-[#14213D] dark:text-white">Índice de Calor (COR-Rio)</div>
                    <ul className="space-y-1.5 text-slate-600 dark:text-[#E5E5E5]/85 font-mono text-[11.5px]">
                      <li>• NC1 (&lt; 27 °C): Conforto Térmico</li>
                      <li>• NC2 (27 a 35,9 °C): Calor Moderado / Cuidado</li>
                      <li>• NC3 (36 a 39,9 °C): Calor Alto (p/ 3+ dias seguidos)</li>
                      <li>• NC4 (40 a 43,9 °C): Calor Muito Alto</li>
                      <li>• NC5 (≥ 44 °C): Calor Extremo</li>
                    </ul>
                  </div>
                </div>
              </section>
            )}
          </div>
        )}
        </main>
      </div>

      {/* Footer */}
      <footer className="border-t border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] mt-12">
        <div className="max-w-[1400px] mx-auto px-4 sm:px-8 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-600 dark:text-[#E5E5E5]/75">
          <div>
            TEMPO em Rio das Ostras · Portal independente de monitoramento meteorológico e marítimo
          </div>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <Wind className="w-3.5 h-3.5 text-[#FF8244]" />
              Fontes: INMET · CPTEC/INPE · Marinha (CHM) · INEA · CEMADEN · Open-Meteo
            </span>

          </div>
        </div>
      </footer>

      <PwaInstallModal
        isOpen={showInstallModal}
        onClose={() => setShowInstallModal(false)}
        deferredPrompt={deferredPrompt}
        onInstallSuccess={() => setIsAppInstalled(true)}
      />
      <SocialExportModal openMeteo={openMeteo} acumulados={acumulados} boletimMeta={boletimMeta} historico={historico} />
    </div>
  );
}
