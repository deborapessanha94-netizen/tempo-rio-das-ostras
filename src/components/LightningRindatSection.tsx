import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Zap,
  RefreshCw,
  ExternalLink,
  MapPin,
  ShieldAlert,
  Radio,
  Layers,
  Activity,
  Navigation,
  Clock,
  Calendar,
} from 'lucide-react';
import type { RindatRaiosDataset } from '../services/siteData';
import { fetchRindatRaiosLive } from '../services/siteData';

interface LightningRindatSectionProps {
  initialData: RindatRaiosDataset | null;
  activeSub: string;
  isDark?: boolean;
}

const RO_CENTER: [number, number] = [-22.5269, -41.9450];
const RINDAT_TMS_BASE = 'https://rindat.com.br/tms/1.0.0';
const RINDAT_TS_URL = 'https://rindat.com.br/riak/rindat/dataatualizacao/';

type MapPreset = 'ro' | 'rj' | 'se';
type BaseLayerMode = 'osm' | 'satellite';

function fmtPct(val?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '0,0%';
  return `${Number(val).toFixed(1).replace('.', ',')}%`;
}

function fmtKm(val?: number | null): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '—';
  return `${Number(val).toFixed(1).replace('.', ',')} km`;
}

export const LightningRindatSection: React.FC<LightningRindatSectionProps> = ({
  initialData,
  activeSub,
  isDark = false,
}) => {
  const [data, setData] = useState<RindatRaiosDataset | null>(initialData);
  const [liveRindatTs, setLiveRindatTs] = useState<string>(initialData?.rindat_atualizacao || '');
  const [refreshing, setRefreshing] = useState(false);
  const [tileCacheBust, setTileCacheBust] = useState<number>(() => Date.now());
  const [baseMode, setBaseMode] = useState<BaseLayerMode>('osm');
  const [showIntervals, setShowIntervals] = useState<boolean>(true);
  const [showInterpolated, setShowInterpolated] = useState<boolean>(true);
  const [showBoundaries, setShowBoundaries] = useState<boolean>(true);
  const [showRings, setShowRings] = useState<boolean>(true);
  const [activePreset, setActivePreset] = useState<MapPreset>('ro');
  const [focusedCity, setFocusedCity] = useState<string | null>(null);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const ringsGroupRef = useRef<L.LayerGroup | null>(null);

  const showSub = (id: string) => activeSub === 'all' || activeSub === id;

  useEffect(() => {
    if (initialData && !data) {
      setData(initialData);
      if (initialData.rindat_atualizacao && !liveRindatTs) {
        setLiveRindatTs(initialData.rindat_atualizacao);
      }
    }
  }, [initialData, data, liveRindatTs]);

  const fetchLiveTimestampAndData = useCallback(async () => {
    setRefreshing(true);
    try {
      const cb = Date.now();
      const [tsResp, jsonResp] = await Promise.allSettled([
        fetch(`${RINDAT_TS_URL}?_cb=${cb}`, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')),
        fetchRindatRaiosLive(),
      ]);

      if (tsResp.status === 'fulfilled' && tsResp.value && tsResp.value.trim().length >= 8) {
        setLiveRindatTs(tsResp.value.trim());
      }
      if (jsonResp.status === 'fulfilled' && jsonResp.value) {
        setData(jsonResp.value);
        if (tsResp.status !== 'fulfilled' || !tsResp.value?.trim()) {
          if (jsonResp.value.rindat_atualizacao) {
            setLiveRindatTs(jsonResp.value.rindat_atualizacao);
          }
        }
      }
      setTileCacheBust(cb);
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveTimestampAndData();
    const timer = window.setInterval(fetchLiveTimestampAndData, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [fetchLiveTimestampAndData]);

  useEffect(() => {
    if (!showSub('mapa')) return;
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: RO_CENTER,
      zoom: 9,
      minZoom: 5,
      maxZoom: 12,
      zoomControl: true,
      attributionControl: true,
    });

    const overlayGroup = L.layerGroup().addTo(map);
    const ringsGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    overlayGroupRef.current = overlayGroup;
    ringsGroupRef.current = ringsGroup;

    const t = window.setTimeout(() => map.invalidateSize(), 180);

    return () => {
      window.clearTimeout(t);
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      overlayGroupRef.current = null;
      ringsGroupRef.current = null;
    };
  }, [activeSub]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }

    const layer =
      baseMode === 'satellite'
        ? L.tileLayer(
            'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
            {
              maxZoom: 18,
              attribution: 'Esri World Imagery',
            }
          )
        : L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
            maxZoom: 18,
            attribution: '&copy; OpenStreetMap',
          });

    layer.addTo(map);
    layer.bringToBack();
    baseLayerRef.current = layer;
  }, [baseMode, activeSub]);

  useEffect(() => {
    const group = overlayGroupRef.current;
    if (!group) return;
    group.clearLayers();

    const commonOpts: L.TileLayerOptions = {
      tms: true,
      minNativeZoom: 5,
      maxNativeZoom: 8,
      minZoom: 5,
      maxZoom: 12,
      attribution: 'RINDAT (SIMEPAR/CEMIG/FURNAS/INPE)',
    };

    if (showInterpolated) {
      L.tileLayer(`${RINDAT_TMS_BASE}/raio_interpolado/{z}/{x}/{y}.png?_cb=${tileCacheBust}`, {
        ...commonOpts,
        opacity: 0.48,
      }).addTo(group);
    }

    if (showIntervals) {
      const intervalLayers = [
        { name: 'raios0060', opacity: 0.72 },
        { name: 'raios0045', opacity: 0.74 },
        { name: 'raios0030', opacity: 0.78 },
        { name: 'raios0015', opacity: 0.86 },
      ];
      for (const lyr of intervalLayers) {
        L.tileLayer(`${RINDAT_TMS_BASE}/${lyr.name}/{z}/{x}/{y}.png?_cb=${tileCacheBust}`, {
          ...commonOpts,
          opacity: lyr.opacity,
        }).addTo(group);
      }
    }

    if (showBoundaries) {
      L.tileLayer(`${RINDAT_TMS_BASE}/contorno/{z}/{x}/{y}.png?_cb=${tileCacheBust}`, {
        ...commonOpts,
        opacity: 0.65,
      }).addTo(group);
    }
  }, [showIntervals, showInterpolated, showBoundaries, tileCacheBust, activeSub]);

  useEffect(() => {
    const rGroup = ringsGroupRef.current;
    if (!rGroup) return;
    rGroup.clearLayers();

    L.circleMarker(RO_CENTER, {
      radius: 6,
      color: '#FFFFFF',
      weight: 2,
      fillColor: '#FF8244',
      fillOpacity: 1,
    })
      .bindTooltip('Rio das Ostras (Centro)', { direction: 'top', offset: [0, -6] })
      .addTo(rGroup);

    if (showRings) {
      const rings = [
        { radius: 15000, color: '#FF8244', dash: '5 5', weight: 1.8 },
        { radius: 30000, color: '#14213D', dash: '6 6', weight: 1.4 },
        { radius: 50000, color: '#14213D', dash: '3 7', weight: 1.2 },
      ];
      for (const ring of rings) {
        L.circle(RO_CENTER, {
          radius: ring.radius,
          color: baseMode === 'satellite' ? '#FFFFFF' : ring.color,
          weight: ring.weight,
          dashArray: ring.dash,
          fill: false,
          interactive: false,
          opacity: 0.78,
        }).addTo(rGroup);
      }
    }
  }, [showRings, baseMode, activeSub]);

  const applyPreset = (preset: MapPreset) => {
    setActivePreset(preset);
    setFocusedCity(null);
    const map = mapRef.current;
    if (!map) return;
    if (preset === 'ro') map.setView(RO_CENTER, 9, { animate: true });
    else if (preset === 'rj') map.setView([-22.45, -42.65], 8, { animate: true });
    else map.setView([-21.8, -44.2], 6, { animate: true });
  };

  const focusMunicipality = (nome: string, lat: number, lon: number) => {
    setFocusedCity(nome);
    const map = mapRef.current;
    if (map) {
      map.setView([lat, lon], 10, { animate: true });
      mapContainerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  const nivelRisco = data?.nivel_risco || 'NORMAL';
  const isHighRisk = nivelRisco === 'ALTO' || nivelRisco === 'ATENÇÃO';
  const nearest = data?.foco_mais_proximo_15min || data?.foco_mais_proximo_60min || null;
  const resumoHoje = data?.resumo_hoje;
  const historicoHoje = data?.historico_hoje || [];
  const historico7d = data?.historico_7d || [];

  return (
    <div className="min-w-0 space-y-6">
      {/* Cabeçalho & 4 KPIs Minimalistas (Padrão #14213D / #FF8244 do Portal) */}
      <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-[#E5E5E5] dark:border-[#233354]">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
              <Zap className="w-6 h-6 text-[#FF8244] shrink-0" />
              Atividade de Raios — Monitoramento RINDAT
            </h1>
            <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/75 mt-1">
              Descargas atmosféricas em tempo real e histórico diário extraídos da rede oficial{' '}
              <strong className="text-[#14213D] dark:text-white">RINDAT</strong> (SIMEPAR · CEMIG · FURNAS · INPE/ELAT) para Rio das Ostras e entorno.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={fetchLiveTimestampAndData}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] text-xs font-mono font-semibold hover:opacity-90 transition cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              {refreshing ? 'Atualizando...' : 'Atualizar RINDAT'}
            </button>
            <a
              href="https://www.rindat.com.br/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs font-mono text-[#14213D] dark:text-white hover:border-[#FF8244] transition"
            >
              <span>Portal RINDAT</span>
              <ExternalLink className="w-3.5 h-3.5 text-[#FF8244]" />
            </a>
          </div>
        </div>

        {/* 4 KPIs Consolidados (Agora + Pico de Hoje) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Nível Agora (Última Hora) */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-white">
                <ShieldAlert className="w-3.5 h-3.5 text-[#FF8244]" /> Agora (1h)
              </span>
              <span className="text-[10.5px]">{data?.tendencia_50km || '—'}</span>
            </div>
            <div
              className={`font-display text-2xl sm:text-3xl font-bold tabular-nums ${
                isHighRisk ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'
              }`}
            >
              {nivelRisco}
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 truncate" title={data?.nivel_titulo}>
              {nearest
                ? `Mais próximo: ${fmtKm(nearest.dist_km)} (${nearest.direcao} · ${nearest.referencia})`
                : 'Sem núcleos na última hora'}
            </div>
          </div>

          {/* Pico de Hoje em Rio das Ostras (15 km) */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-white">
                <Zap className="w-3.5 h-3.5 text-[#FF8244]" /> Pico Hoje (15 km)
              </span>
              {resumoHoje?.hora_pico_15km && (
                <span className="text-[10.5px] shrink-0">às {resumoHoje.hora_pico_15km}</span>
              )}
            </div>
            <div
              className={`font-display text-2xl sm:text-3xl font-bold tabular-nums ${
                resumoHoje?.teve_atividade_municipio_15km ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'
              }`}
            >
              {resumoHoje ? fmtPct(resumoHoje.pico_cobertura_15km_pct) : fmtPct(data?.resumo_raios?.cobertura_15min_15km_pct)}
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 font-mono">
              Intensidade:{' '}
              <strong className="text-[#14213D] dark:text-white">
                {resumoHoje?.pico_intensidade_15km || data?.intensidade_15km || '—'}
              </strong>
              {resumoHoje?.pico_nivel ? ` · ${resumoHoje.pico_nivel}` : ''}
            </div>
          </div>

          {/* Foco Mais Próximo Registrado Hoje */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-white">
                <Activity className="w-3.5 h-3.5 text-[#FF8244]" /> Mais Próximo Hoje
              </span>
              {resumoHoje?.menor_distancia_hora && (
                <span className="text-[10.5px] shrink-0">às {resumoHoje.menor_distancia_hora}</span>
              )}
            </div>
            <div className="font-display text-2xl sm:text-3xl font-bold text-[#14213D] dark:text-white tabular-nums">
              {resumoHoje?.menor_distancia_km != null ? fmtKm(resumoHoje.menor_distancia_km) : '—'}
            </div>
            <div className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 truncate">
              {resumoHoje?.menor_distancia_ref
                ? `${resumoHoje.menor_distancia_dir || '—'} · ${resumoHoje.menor_distancia_ref}`
                : 'Sem aproximação registrada hoje'}
            </div>
          </div>

          {/* Carimbo Oficial RINDAT ao Vivo */}
          <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px] font-mono uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
              <span className="inline-flex items-center gap-1 font-semibold text-[#14213D] dark:text-white">
                <Radio className="w-3.5 h-3.5 text-emerald-500" /> Atualização RINDAT
              </span>
              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Ao vivo
              </span>
            </div>
            <div className="font-mono text-lg sm:text-xl font-bold text-[#14213D] dark:text-white tabular-nums leading-snug pt-0.5">
              {liveRindatTs || data?.rindat_atualizacao || 'Sincronizando...'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
              {resumoHoje?.primeiro_registro_ativo
                ? `Janela ativa hoje: ${resumoHoje.primeiro_registro_ativo}–${resumoHoje.ultimo_registro_ativo} BRT`
                : `Coleta analítica: ${data?.coletado_em_brt || '—'} BRT`}
            </div>
          </div>
        </div>

        {/* Faixa de Resumo do Dia em Rio das Ostras */}
        {resumoHoje && (
          <div className="px-4 py-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    resumoHoje.teve_atividade_municipio_15km ? 'bg-[#FF8244]' : 'bg-emerald-500'
                  }`}
                />
                {resumoHoje.teve_atividade_municipio_15km
                  ? `Atividade de raios registrada hoje (${resumoHoje.data_br}) em Rio das Ostras`
                  : resumoHoje.teve_atividade_hoje
                    ? `Atividade elétrica registrada hoje (${resumoHoje.data_br}) na região de entorno (até 50 km)`
                    : `Sem registro de descargas elétricas hoje (${resumoHoje.data_br}) em Rio das Ostras`}
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/65">
                {resumoHoje.leituras_com_raios}/{resumoHoje.total_leituras} capturas RINDAT com raios hoje
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-[#E5E5E5]/75 leading-relaxed">
              {resumoHoje.teve_atividade_municipio_15km ? (
                <>
                  Pico no município (raio 15 km): <strong className="text-[#FF8244]">{fmtPct(resumoHoje.pico_cobertura_15km_pct)}</strong>{' '}
                  {resumoHoje.hora_pico_15km ? `às ${resumoHoje.hora_pico_15km}` : ''} · Intensidade máxima{' '}
                  <strong className="text-[#14213D] dark:text-white">{resumoHoje.pico_intensidade_15km}</strong> · Raio 50 km chegou a{' '}
                  <strong className="text-[#14213D] dark:text-white">{fmtPct(resumoHoje.pico_cobertura_50km_pct)}</strong>
                  {resumoHoje.hora_pico_50km ? ` às ${resumoHoje.hora_pico_50km}` : ''}.{' '}
                  {nivelRisco === 'NORMAL' ? 'No momento (última hora), a atividade já se dissipou sobre o município.' : data?.nivel_descricao}
                </>
              ) : (
                data?.nivel_descricao
              )}
            </p>
          </div>
        )}
      </section>

      {/* SEÇÃO 1: Registros de Hoje (Linha do Tempo RINDAT) & Histórico de 7 Dias */}
      {showSub('historico') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-6">
          <div className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <Clock className="w-5 h-5 text-[#FF8244]" />
                Registros de Raios Hoje em Rio das Ostras ({resumoHoje?.data_br || 'Hoje'})
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Como o mapa aberto da RINDAT exibe apenas os últimos 60 minutos, o portal arquiva automaticamente cada leitura RINDAT ao longo do dia para manter o registro completo da tempestade elétrica.
              </p>
            </div>

            {historicoHoje.length > 0 ? (
              <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                      <th className="py-2.5 px-3">Horário RINDAT</th>
                      <th className="py-2.5 px-3">Nível</th>
                      <th className="py-2.5 px-3">Intensidade (15 km)</th>
                      <th className="py-2.5 px-3 text-right">Área 15 km (15m)</th>
                      <th className="py-2.5 px-3 text-right">Área 50 km (15m)</th>
                      <th className="py-2.5 px-3 text-right">Foco Mais Próximo</th>
                      <th className="py-2.5 px-3">Municípios Ativos (15 min)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                    {[...historicoHoje].reverse().map((pt) => {
                      const activePt = pt.cobertura_15min_15km_pct > 0 || pt.nivel_risco === 'ALTO' || pt.nivel_risco === 'ATENÇÃO';
                      return (
                        <tr key={`${pt.data_iso}-${pt.hora_brt}`} className="hover:bg-[#F7F8FA]/80 dark:hover:bg-[#0B1324]/60 transition-colors">
                          <td className="py-2.5 px-3 font-mono font-semibold text-[#14213D] dark:text-white whitespace-nowrap">
                            {pt.hora_brt} BRT
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${activePt ? 'bg-[#FF8244]' : 'bg-emerald-500'}`}
                              />
                              <strong className={activePt ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'}>
                                {pt.nivel_risco}
                              </strong>
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono whitespace-nowrap">
                            <span className={pt.intensidade_15km === 'Forte' ? 'font-semibold text-[#FF8244]' : 'text-[#14213D] dark:text-white'}>
                              {pt.intensidade_15km}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-semibold ${
                              pt.cobertura_15min_15km_pct > 0 ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'
                            }`}
                          >
                            {fmtPct(pt.cobertura_15min_15km_pct)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#14213D] dark:text-white">
                            {fmtPct(pt.cobertura_15min_50km_pct)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                            {pt.mais_proximo_km !== null
                              ? `${fmtKm(pt.mais_proximo_km)} (${pt.mais_proximo_dir || '—'} · ${pt.mais_proximo_ref || ''})`
                              : 'Sem registro'}
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-slate-600 dark:text-[#E5E5E5]/75">
                            {pt.municipios_ativos_15min && pt.municipios_ativos_15min.length > 0
                              ? pt.municipios_ativos_15min.join(', ')
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-5 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-center text-xs text-slate-500 dark:text-[#E5E5E5]/70">
                Aguardando a primeira leitura consolidada da RINDAT hoje.
              </div>
            )}
          </div>

          {/* Histórico Diário (Últimos 7 Dias) */}
          {historico7d.length > 0 && (
            <div className="space-y-3 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
              <div>
                <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-[#FF8244]" />
                  Histórico Diário — Últimos 7 Dias (RINDAT)
                </h3>
                <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                  Resumo consolidado por dia dos picos de atividade elétrica observados pela RINDAT em Rio das Ostras.
                </p>
              </div>

              <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                      <th className="py-2.5 px-3">Data</th>
                      <th className="py-2.5 px-3">Ocorrência (RO 15 km)</th>
                      <th className="py-2.5 px-3">Pico / Intensidade</th>
                      <th className="py-2.5 px-3 text-right">Pico 15 km</th>
                      <th className="py-2.5 px-3 text-right">Pico 50 km</th>
                      <th className="py-2.5 px-3 text-right">Menor Distância</th>
                      <th className="py-2.5 px-3 text-right">Janela Ativa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] font-mono">
                    {historico7d.map((day) => (
                      <tr key={day.data_iso} className="hover:bg-[#F7F8FA]/80 dark:hover:bg-[#0B1324]/60 transition-colors">
                        <td className="py-2 px-3 font-semibold text-[#14213D] dark:text-white whitespace-nowrap">
                          {day.data_br}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                day.teve_atividade_municipio_15km ? 'bg-[#FF8244]' : 'bg-emerald-500'
                              }`}
                            />
                            <span className={day.teve_atividade_municipio_15km ? 'font-semibold text-[#FF8244]' : 'text-slate-600 dark:text-[#E5E5E5]/75'}>
                              {day.teve_atividade_municipio_15km
                                ? 'Sim (Raios em RO)'
                                : day.teve_atividade_hoje
                                  ? 'Entorno (até 50 km)'
                                  : 'Sem registros'}
                            </span>
                          </span>
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap text-[#14213D] dark:text-white">
                          <strong>{day.pico_nivel}</strong> · {day.pico_intensidade_15km}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap">
                          <strong className={day.pico_cobertura_15km_pct > 0 ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'}>
                            {fmtPct(day.pico_cobertura_15km_pct)}
                          </strong>
                          {day.hora_pico_15km && (
                            <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60 ml-1">
                              ({day.hora_pico_15km})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-[#14213D] dark:text-white">
                          <strong>{fmtPct(day.pico_cobertura_50km_pct)}</strong>
                          {day.hora_pico_50km && (
                            <span className="text-[10.5px] text-slate-500 dark:text-[#E5E5E5]/60 ml-1">
                              ({day.hora_pico_50km})
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3 text-right tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                          {day.menor_distancia_km !== null
                            ? `${fmtKm(day.menor_distancia_km)} (${day.menor_distancia_hora || '--'})`
                            : '—'}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                          {day.primeiro_registro_ativo
                            ? `${day.primeiro_registro_ativo}–${day.ultimo_registro_ativo}`
                            : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* SEÇÃO 2: Mapa Ao Vivo RINDAT */}
      {showSub('mapa') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <Layers className="w-5 h-5 text-[#FF8244]" />
                Mapa de Descargas Atmosféricas em Tempo Real (RINDAT)
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Camadas TMS oficiais da RINDAT (última hora) sobrepostas a Rio das Ostras com anéis de distância de 15 km, 30 km e 50 km.
                {focusedCity ? ` · Foco atual: ${focusedCity}` : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              {(
                [
                  ['ro', 'Rio das Ostras'],
                  ['rj', 'Estado do RJ'],
                  ['se', 'Sudeste'],
                ] as Array<[MapPreset, string]>
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyPreset(id)}
                  className={`px-2.5 py-1 rounded-lg border transition-colors cursor-pointer ${
                    activePreset === id && !focusedCity
                      ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                      : 'bg-[#F7F8FA] dark:bg-[#0B1324] text-slate-700 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354] hover:border-[#FF8244]'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-xs font-mono">
            <div className="flex flex-wrap items-center gap-3">
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#14213D] dark:text-white">
                <input
                  type="checkbox"
                  checked={showIntervals}
                  onChange={(e) => setShowIntervals(e.target.checked)}
                  className="accent-[#FF8244] cursor-pointer"
                />
                <span>Raios (Última Hora)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#14213D] dark:text-white">
                <input
                  type="checkbox"
                  checked={showInterpolated}
                  onChange={(e) => setShowInterpolated(e.target.checked)}
                  className="accent-[#FF8244] cursor-pointer"
                />
                <span>Intensidade</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#14213D] dark:text-white">
                <input
                  type="checkbox"
                  checked={showBoundaries}
                  onChange={(e) => setShowBoundaries(e.target.checked)}
                  className="accent-[#FF8244] cursor-pointer"
                />
                <span>Municípios</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#14213D] dark:text-white">
                <input
                  type="checkbox"
                  checked={showRings}
                  onChange={(e) => setShowRings(e.target.checked)}
                  className="accent-[#FF8244] cursor-pointer"
                />
                <span>Anéis 15/30/50 km</span>
              </label>
            </div>

            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setBaseMode('osm')}
                className={`px-2.5 py-1 rounded-md border text-[11px] transition cursor-pointer ${
                  baseMode === 'osm'
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                    : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354]'
                }`}
              >
                Mapa (OSM)
              </button>
              <button
                type="button"
                onClick={() => setBaseMode('satellite')}
                className={`px-2.5 py-1 rounded-md border text-[11px] transition cursor-pointer ${
                  baseMode === 'satellite'
                    ? 'bg-[#14213D] dark:bg-[#FF8244] text-white dark:text-[#000000] border-[#14213D] dark:border-[#FF8244] font-semibold'
                    : 'bg-white dark:bg-[#14213D] text-slate-600 dark:text-[#E5E5E5]/80 border-[#E5E5E5] dark:border-[#233354]'
                }`}
              >
                Satélite
              </button>
            </div>
          </div>

          <div className="relative rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#F7F8FA] dark:bg-[#0B1324]">
            <style>{`
              .rindat-map-wrap .leaflet-container { font-family: inherit; z-index: 1; }
              .rindat-map-dark .leaflet-tile-pane { filter: brightness(0.92) contrast(1.04); }
            `}</style>
            <div
              ref={mapContainerRef}
              className={`rindat-map-wrap w-full h-[420px] sm:h-[520px] ${isDark && baseMode === 'osm' ? 'rindat-map-dark' : ''}`}
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 px-4 py-3 rounded-lg bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] text-[11px] font-mono">
            <div className="space-y-1.5">
              <div className="uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65 font-semibold">
                Raios na Última Hora (Intervalos RINDAT)
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#14213D] dark:text-white">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-2.5 rounded-xs bg-[#FF0000] inline-block border border-black/15" />
                  -15 min até Agora
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-2.5 rounded-xs bg-[#EAB308] inline-block border border-black/15" />
                  -30 a -15 min
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-2.5 rounded-xs bg-[#16A34A] inline-block border border-black/15" />
                  -45 a -30 min
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3.5 h-2.5 rounded-xs bg-[#00FFFF] inline-block border border-black/15" />
                  -60 a -45 min
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/65 font-semibold">
                Intensidade de Ocorrências (Interpolado)
              </div>
              <div className="space-y-1">
                <div
                  className="h-2.5 w-full rounded-sm border border-black/10"
                  style={{
                    background:
                      'linear-gradient(90deg, #00FFFF 0%, #007FFF 16%, #0000FF 30%, #00D800 44%, #FFFF00 56%, #B4B400 66%, #FF7F00 76%, #FF0000 86%, #FF00FF 93%, #7A0000 100%)',
                  }}
                />
                <div className="flex items-center justify-between text-[10px] text-slate-600 dark:text-[#E5E5E5]/75">
                  <span>Fraco</span>
                  <span>Moderado</span>
                  <span>Forte</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* SEÇÃO 3: Proximidade por Janela (Última Hora) & Panorama Regional */}
      {showSub('proximidade') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-6">
          <div className="space-y-3">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <Navigation className="w-5 h-5 text-[#FF8244]" />
                Última Hora por Raio de Distância (Tempo Real)
              </h2>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Percentual de cobertura espacial com descargas ativas nas grades oficiais da RINDAT nos últimos 60 minutos.
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                    <th className="py-2.5 px-3">Janela RINDAT</th>
                    <th className="py-2.5 px-3 text-right">Raio 15 km</th>
                    <th className="py-2.5 px-3 text-right">Raio 30 km</th>
                    <th className="py-2.5 px-3 text-right">Raio 50 km</th>
                    <th className="py-2.5 px-3 text-right">Raio 100 km</th>
                    <th className="py-2.5 px-3 text-right">Foco Mais Próximo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354] font-mono">
                  {(data?.janelas || []).map((w) => (
                    <tr key={w.id} className="hover:bg-[#F7F8FA]/80 dark:hover:bg-[#0B1324]/60 transition-colors">
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2 font-semibold text-[#14213D] dark:text-white">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0 border border-black/15"
                            style={{ backgroundColor: w.cor_hex }}
                          />
                          {w.label}
                        </span>
                      </td>
                      <td
                        className={`py-2.5 px-3 text-right tabular-nums whitespace-nowrap font-semibold ${
                          w.cobertura_15km_pct > 0 ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'
                        }`}
                      >
                        {fmtPct(w.cobertura_15km_pct)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[#14213D] dark:text-white">
                        {fmtPct(w.cobertura_30km_pct)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-[#14213D] dark:text-white">
                        {fmtPct(w.cobertura_50km_pct)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                        {fmtPct(w.cobertura_100km_pct)}
                      </td>
                      <td className="py-2.5 px-3 text-right tabular-nums whitespace-nowrap text-slate-600 dark:text-[#E5E5E5]/80">
                        {w.mais_proximo_km !== null
                          ? `${fmtKm(w.mais_proximo_km)} (${w.mais_proximo_dir || '—'} · ${w.mais_proximo_ref || ''})`
                          : 'Sem registro'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="space-y-3 pt-2 border-t border-[#E5E5E5] dark:border-[#233354]">
            <div>
              <h3 className="font-display text-base font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
                <MapPin className="w-4 h-4 text-[#FF8244]" />
                Panorama Regional — Municípios do Entorno (Última Hora · Raio 15 km)
              </h3>
              <p className="text-xs text-slate-500 dark:text-[#E5E5E5]/70 mt-0.5">
                Clique em qualquer município para centralizar o mapa RINDAT sobre a localidade.
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border border-[#E5E5E5] dark:border-[#233354]">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#F7F8FA] dark:bg-[#0B1324] border-b border-[#E5E5E5] dark:border-[#233354] font-mono text-[10.5px] uppercase tracking-wide text-slate-500 dark:text-[#E5E5E5]/70">
                    <th className="py-2.5 px-3">Município</th>
                    <th className="py-2.5 px-3">Distância de RO</th>
                    <th className="py-2.5 px-3 text-right">Últimos 15 min</th>
                    <th className="py-2.5 px-3 text-right">Última Hora</th>
                    <th className="py-2.5 px-3 text-right">Intensidade</th>
                    <th className="py-2.5 px-3 text-right">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E5] dark:divide-[#233354]">
                  {(data?.municipios_entorno || []).map((m) => {
                    const isActiveNow = m.cobertura_15min_pct > 0;
                    return (
                      <tr
                        key={m.nome}
                        onClick={() => focusMunicipality(m.nome, m.lat, m.lon)}
                        className="hover:bg-[#F7F8FA] dark:hover:bg-[#0B1324]/70 transition-colors cursor-pointer"
                        title={`Centralizar mapa em ${m.nome}`}
                      >
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-[#14213D] dark:text-white flex items-center gap-1.5">
                            {m.nome === 'Rio das Ostras' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#FF8244] shrink-0" />
                            )}
                            <span>{m.nome}</span>
                          </div>
                          <div className="text-[10.5px] font-mono text-slate-500 dark:text-[#E5E5E5]/60">
                            {m.regiao}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600 dark:text-[#E5E5E5]/75 whitespace-nowrap">
                          {m.dist_ro_km < 0.5 ? 'Referência' : `${fmtKm(m.dist_ro_km)} (${m.direcao_ro})`}
                        </td>
                        <td
                          className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-semibold ${
                            isActiveNow ? 'text-[#FF8244]' : 'text-[#14213D] dark:text-white'
                          }`}
                        >
                          {fmtPct(m.cobertura_15min_pct)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#14213D] dark:text-white">
                          {fmtPct(m.cobertura_60min_pct)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                          <span
                            className={
                              m.intensidade_nivel >= 3
                                ? 'font-semibold text-[#FF8244]'
                                : 'text-[#14213D] dark:text-white'
                            }
                          >
                            {m.intensidade}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-[11px] whitespace-nowrap">
                          <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-[#E5E5E5]/80">
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                isActiveNow
                                  ? 'bg-[#FF8244]'
                                  : m.cobertura_60min_pct > 0
                                    ? 'bg-[#14213D] dark:bg-[#E5E5E5]'
                                    : 'bg-emerald-500'
                              }`}
                            />
                            {m.status}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      )}

      {/* SEÇÃO 4: Orientações de Segurança & Sobre a RINDAT */}
      {showSub('seguranca') && (
        <section className="min-w-0 bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] rounded-xl p-4 sm:p-6 space-y-4">
          <h2 className="font-display text-lg font-semibold text-[#14213D] dark:text-white flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-[#FF8244]" />
            Segurança sob Tempestades Elétricas &amp; Fonte Oficial
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs leading-relaxed">
            <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2">
              <div className="font-mono text-[11px] uppercase tracking-wide font-semibold text-[#14213D] dark:text-white">
                Protocolo Prático de Proteção
              </div>
              <ul className="space-y-1.5 text-slate-600 dark:text-[#E5E5E5]/80 list-disc pl-4">
                <li>
                  <strong className="text-[#14213D] dark:text-white">Praias, lagoas e áreas abertas:</strong> saia da água e da faixa de areia ao observar descargas no raio de 15 a 30 km ou ouvir trovões.
                </li>
                <li>
                  <strong className="text-[#14213D] dark:text-white">Abrigo seguro:</strong> procure edificações fechadas ou veículos com teto metálico fechado; nunca se abrigue sob árvores isoladas, quiosques abertos ou postes.
                </li>
                <li>
                  <strong className="text-[#14213D] dark:text-white">Dentro de casa:</strong> evite contato com aparelhos ligados à tomada, torneiras metálicas e duchas elétricas durante a passagem da célula.
                </li>
                <li>
                  <strong className="text-[#14213D] dark:text-white">Regra dos 30 minutos:</strong> aguarde ao menos 30 minutos após o último trovão ou o afastamento dos núcleos vermelhos/amarelos no mapa RINDAT antes de retornar a atividades ao ar livre.
                </li>
              </ul>
            </div>

            <div className="p-4 rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] space-y-2 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="font-mono text-[11px] uppercase tracking-wide font-semibold text-[#14213D] dark:text-white">
                  Sobre a Rede RINDAT
                </div>
                <p className="text-slate-600 dark:text-[#E5E5E5]/80">
                  A <strong>RINDAT (Rede Integrada Nacional de Detecção de Descargas Atmosféricas)</strong> monitora descargas elétricas nuvem-solo em tempo real por sensores distribuídos no Centro-Sul, Sudeste e parte do Nordeste/Centro-Oeste do Brasil, integrando dados do <strong>SIMEPAR</strong>, <strong>CEMIG</strong>, <strong>FURNAS</strong> e <strong>INPE / ELAT</strong>.
                </p>
                <p className="text-slate-600 dark:text-[#E5E5E5]/80">
                  O mapa carrega diretamente as camadas ao vivo da RINDAT (última hora), enquanto nosso portal registra automaticamente cada captura ao longo do dia para manter o histórico diário e de 7 dias sempre visível.
                </p>
              </div>
              <div className="pt-2 border-t border-[#E5E5E5] dark:border-[#233354] flex items-center justify-between text-[11px] font-mono">
                <span className="text-slate-500 dark:text-[#E5E5E5]/65">Fonte: rindat.com.br</span>
                <a
                  href="https://www.rindat.com.br/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#14213D] dark:text-[#FF8244] hover:underline font-semibold"
                >
                  Abrir site oficial <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
