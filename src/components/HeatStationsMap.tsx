import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { HeatStationReading } from '../services/heatIndex';

interface HeatStationsMapProps {
  stations: HeatStationReading[];
  isDark: boolean;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function createHeatPinIcon(icValue: number | null, fillHex: string): L.DivIcon {
  const label = icValue !== null && Number.isFinite(icValue) ? `${icValue.toFixed(1)}°` : '--';
  const html = `
    <div style="position:relative;width:54px;height:62px;display:flex;align-items:center;justify-content:center;filter:drop-shadow(0 3px 6px rgba(0,0,0,0.38));">
      <svg viewBox="0 0 54 64" width="54" height="62" style="display:block;overflow:visible;">
        <path d="M27 2 C13.2 2 2 13.2 2 27 C2 43.2 27 61 27 61 C27 61 52 43.2 52 27 C52 13.2 40.8 2 27 2 Z"
              fill="${escapeHtml(fillHex)}"
              stroke="#FFFFFF"
              stroke-width="2.6" />
        <circle cx="27" cy="25" r="19" fill="rgba(0,0,0,0.12)" />
        <text x="27" y="29"
              text-anchor="middle"
              font-family="JetBrains Mono, ui-monospace, monospace"
              font-size="13.5"
              font-weight="800"
              fill="#FFFFFF">${escapeHtml(label)}</text>
      </svg>
    </div>
  `;

  return L.divIcon({
    className: 'heat-station-pin-icon',
    html,
    iconSize: [54, 62],
    iconAnchor: [27, 60],
    popupAnchor: [0, -54],
  });
}

// Coordenadas geográficas de referência para o mapa estático offline/failover (Município de Rio das Ostras)
const GEO_BOUNDS = {
  minLon: -42.06,
  maxLon: -41.86,
  minLat: -22.56,
  maxLat: -22.41,
};

function projectGeoToSvg(lat: number, lon: number): [number, number] {
  const x = ((lon - GEO_BOUNDS.minLon) / (GEO_BOUNDS.maxLon - GEO_BOUNDS.minLon)) * 600;
  const y = ((GEO_BOUNDS.maxLat - lat) / (GEO_BOUNDS.maxLat - GEO_BOUNDS.minLat)) * 320;
  return [Math.max(24, Math.min(576, x)), Math.max(24, Math.min(296, y))];
}

function buildPolyPoints(coords: Array<[number, number]>): string {
  return coords.map(([la, lo]) => projectGeoToSvg(la, lo).map((v) => v.toFixed(1)).join(',')).join(' ');
}

export const HeatStationsMap: React.FC<HeatStationsMapProps> = ({ stations, isDark }) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const lastFittedKeyRef = useRef<string>('');

  const [mapMode, setMapMode] = useState<'leaflet' | 'static'>('leaflet');
  const [tileStatus, setTileStatus] = useState<'carto' | 'osm' | 'static'>('carto');
  const [selectedStaticCode, setSelectedStaticCode] = useState<string | null>(null);

  const mappableStations = useMemo(
    () =>
      stations.filter(
        (s) =>
          s.lat !== null &&
          s.lat !== undefined &&
          s.lon !== null &&
          s.lon !== undefined &&
          Number.isFinite(Number(s.lat)) &&
          Number.isFinite(Number(s.lon))
      ),
    [stations]
  );

  useEffect(() => {
    if (mapMode === 'static') return;
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: [-22.495, -41.975],
      zoom: 11,
      scrollWheelZoom: false,
      attributionControl: true,
    });

    let loadedTiles = 0;
    let errorTiles = 0;
    let currentProvider: 'carto' | 'osm' = 'carto';

    const cartoUrl = isDark
      ? 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
      : 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png';
    const osmUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const attachProvider = (provider: 'carto' | 'osm') => {
      if (tileLayerRef.current) {
        map.removeLayer(tileLayerRef.current);
      }
      currentProvider = provider;
      errorTiles = 0;
      setTileStatus(provider);

      const url = provider === 'carto' ? cartoUrl : osmUrl;
      const layer = L.tileLayer(url, {
        attribution: provider === 'carto' ? '&copy; OpenStreetMap &copy; CARTO' : '&copy; OpenStreetMap',
        maxZoom: 18,
        crossOrigin: true,
      });

      layer.on('tileload', () => {
        loadedTiles += 1;
      });

      layer.on('tileerror', () => {
        errorTiles += 1;
        if (currentProvider === 'carto' && errorTiles >= 3 && loadedTiles === 0) {
          attachProvider('osm');
        } else if (currentProvider === 'osm' && errorTiles >= 4 && loadedTiles === 0) {
          setTileStatus('static');
          setMapMode('static');
        }
      });

      layer.addTo(map);
      tileLayerRef.current = layer;
    };

    attachProvider('carto');

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            map.invalidateSize({ animate: false });
          })
        : null;
    if (ro) ro.observe(el);

    const timer = window.setTimeout(() => {
      map.invalidateSize({ animate: false });
    }, 150);

    // Watchdog: se após 4.5s nenhum azulejo carregou na rede do usuário, alterna para mapa vetorial estático
    const tileWatchdog = window.setTimeout(() => {
      if (loadedTiles === 0) {
        if (currentProvider === 'carto') {
          attachProvider('osm');
          window.setTimeout(() => {
            if (loadedTiles === 0) {
              setTileStatus('static');
              setMapMode('static');
            }
          }, 3000);
        } else {
          setTileStatus('static');
          setMapMode('static');
        }
      }
    }, 4500);

    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(tileWatchdog);
      if (ro) ro.disconnect();
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      tileLayerRef.current = null;
      lastFittedKeyRef.current = '';
    };
  }, [mapMode, isDark]);

  useEffect(() => {
    if (mapMode === 'static') return;
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    if (mappableStations.length === 0) return;

    const latLngs: L.LatLngExpression[] = [];

    mappableStations.forEach((st) => {
      const lat = Number(st.lat);
      const lon = Number(st.lon);
      latLngs.push([lat, lon]);

      const icText = st.ic_c !== null && Number.isFinite(st.ic_c) ? `${st.ic_c.toFixed(1)}°C` : 'Aguardando';
      const sensText =
        st.sensacao_c !== null && st.sensacao_c !== undefined && Number.isFinite(st.sensacao_c)
          ? `${st.sensacao_c.toFixed(1)}°C`
          : '—';
      const peakVal = st.ic_max_hoje ?? st.ic_c;
      const peakText =
        peakVal !== null && peakVal !== undefined && Number.isFinite(peakVal)
          ? `${Number(peakVal).toFixed(1)}°C${st.hora_ic_max_hoje ? ` (${st.hora_ic_max_hoje})` : ''}`
          : '—';
      const qcFlagged = Boolean(st.qc && !st.qc.aprovada);
      const qcWarnHtml = qcFlagged
        ? `<div style="background:#FEF3C7;border:1px solid #F59E0B;color:#92400E;font-size:10.5px;padding:4px 7px;border-radius:6px;margin-bottom:7px;line-height:1.35;"><strong>QC ${escapeHtml(st.qc!.status_label)}:</strong> ${escapeHtml(st.qc!.motivo)}</div>`
        : '';
      const wuFeelsText =
        st.feels_like_wu_c !== null && st.feels_like_wu_c !== undefined
          ? `${Number(st.feels_like_wu_c).toFixed(1)}°C${st.feels_like_wu_sinalizado ? ' ⚠' : ''}`
          : 'sem dado';
      const popupHtml = `
        <div style="min-width:225px;font-family:Inter,system-ui,sans-serif;color:#14213D;">
          <div style="font-weight:700;font-size:13px;text-align:center;margin-bottom:6px;">${escapeHtml(st.nome)}</div>
          <div style="background:${escapeHtml(st.cor_hex)};color:#FFFFFF;font-weight:700;font-size:11px;text-align:center;padding:3px 8px;border-radius:6px;margin-bottom:8px;">
            ${escapeHtml(st.faixa)}
          </div>
          ${qcWarnHtml}
          <div style="font-family:'JetBrains Mono',monospace;font-size:11.5px;line-height:1.55;">
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Temperatura:</span>
              <strong>${st.temp_c != null ? `${st.temp_c.toFixed(1)}°C` : 'sem dado'}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Umidade:</span>
              <strong>${st.ur_pct != null ? `${st.ur_pct}%` : 'sem dado'}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Sensação · site (Steadman):</span>
              <strong style="color:#C2410C;">${escapeHtml(sensText)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">IC · site (NOAA):</span>
              <strong style="color:${escapeHtml(st.cor_hex)};">${escapeHtml(icText)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;">
              <span style="color:#475569;">Feels Like · estação (WU):</span>
              <strong style="color:#1D4ED8;">${escapeHtml(wuFeelsText)}</strong>
            </div>
            <div style="display:flex;justify-content:space-between;gap:12px;margin-top:4px;padding-top:4px;border-top:1px dashed #CBD5E1;">
              <span style="color:#475569;">Pico IC · site (NOAA):</span>
              <strong style="color:${escapeHtml(st.cor_pico_hoje || st.cor_hex)};">${escapeHtml(peakText)}</strong>
            </div>
          </div>
          <div style="margin-top:6px;padding-top:4px;border-top:1px solid #E2E8F0;font-size:10px;color:#64748B;display:flex;justify-content:space-between;">
            <span>${escapeHtml(st.codigo)}</span>
            <span>${escapeHtml((st.ultima_leitura || '').slice(11, 16) || st.ultima_leitura || '')}</span>
          </div>
        </div>
      `;

      const marker = L.marker([lat, lon], {
        icon: createHeatPinIcon(st.ic_c, st.cor_hex),
        title: `${st.nome} — IC ${icText}`,
      });
      marker.bindPopup(popupHtml);
      marker.addTo(group);
    });

    const fitKey = mappableStations.map((s) => s.codigo).sort().join('|');
    if (fitKey !== lastFittedKeyRef.current) {
      lastFittedKeyRef.current = fitKey;
      if (latLngs.length === 1) {
        map.setView(latLngs[0], 13);
      } else {
        map.fitBounds(L.latLngBounds(latLngs), { padding: [44, 44], maxZoom: 13 });
      }
    }
  }, [mappableStations, mapMode]);

  const selectedStaticStation = useMemo(() => {
    if (!selectedStaticCode) return mappableStations[0] || null;
    return mappableStations.find((s) => s.codigo === selectedStaticCode) || mappableStations[0] || null;
  }, [mappableStations, selectedStaticCode]);

  const coastPolygonPoints = useMemo(
    () =>
      buildPolyPoints([
        [-22.41, -41.86],
        [-22.445, -41.88],
        [-22.482, -41.908],
        [-22.515, -41.922],
        [-22.529, -41.944],
        [-22.536, -41.958],
        [-22.548, -41.985],
        [-22.56, -42.01],
        [-22.56, -41.86],
      ]),
    []
  );

  const rodoviaPoints = useMemo(
    () =>
      buildPolyPoints([
        [-22.42, -41.892],
        [-22.47, -41.918],
        [-22.524, -41.946],
        [-22.545, -41.985],
        [-22.558, -42.02],
      ]),
    []
  );

  const br101Points = useMemo(
    () =>
      buildPolyPoints([
        [-22.42, -42.02],
        [-22.46, -42.045],
        [-22.515, -42.055],
      ]),
    []
  );

  const jundiaRiverPoints = useMemo(
    () =>
      buildPolyPoints([
        [-22.445, -42.035],
        [-22.488, -41.99],
        [-22.515, -41.965],
        [-22.528, -41.945],
      ]),
    []
  );

  return (
    <div className="rounded-xl bg-[#F7F8FA] dark:bg-[#0B1324] border border-[#E5E5E5] dark:border-[#233354] p-3 sm:p-4 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="font-display text-sm sm:text-base font-bold text-[#14213D] dark:text-white">
            Mapa das Estações
          </h4>
          <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] text-slate-600 dark:text-[#E5E5E5]/75">
            {mapMode === 'static'
              ? 'Mapa Vetorial Offline'
              : tileStatus === 'carto'
                ? 'CartoDB Voyager'
                : 'OpenStreetMap'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline-block text-[10px] font-mono text-slate-500 dark:text-[#E5E5E5]/65">
            Clique no pino para detalhes
          </span>
          <button
            type="button"
            onClick={() => setMapMode((m) => (m === 'leaflet' ? 'static' : 'leaflet'))}
            className="px-2.5 py-1 rounded-md text-[11px] font-mono font-semibold border border-[#E5E5E5] dark:border-[#233354] bg-white dark:bg-[#14213D] text-[#14213D] dark:text-[#E5E5E5] hover:border-[#FF8244] cursor-pointer transition-colors"
          >
            {mapMode === 'leaflet' ? 'Mapa Esquemático' : 'Tentar Mapa Satélite/Rua'}
          </button>
        </div>
      </div>

      <style>{`
        .heat-station-pin-icon { background: transparent !important; border: none !important; }
        .heat-leaflet-dark .leaflet-tile-pane { filter: brightness(0.92) contrast(1.04); }
      `}</style>

      {mapMode === 'leaflet' ? (
        <div
          className={`relative isolate z-0 w-full h-72 sm:h-80 rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-slate-100 dark:bg-[#0D1526] ${
            isDark ? 'heat-leaflet-dark' : ''
          }`}
        >
          <div ref={containerRef} className="w-full h-full" />
          {mappableStations.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 dark:text-[#E5E5E5]/70 pointer-events-none">
              Aguardando coordenadas das estações ativas...
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
          <div className="lg:col-span-8 relative w-full h-72 sm:h-80 rounded-xl overflow-hidden border border-[#E5E5E5] dark:border-[#233354] bg-[#E8EEF5] dark:bg-[#0B172A]">
            <svg viewBox="0 0 600 320" className="w-full h-full select-none" role="img" aria-label="Mapa esquemático costeiro de Rio das Ostras com estações">
              {/* Terra firme */}
              <rect
                x="0"
                y="0"
                width="600"
                height="320"
                fill={isDark ? '#14213D' : '#F1F5F9'}
              />
              {/* Oceano Atlântico */}
              <polygon
                points={coastPolygonPoints}
                fill={isDark ? '#0A2540' : '#BAE6FD'}
              />
              {/* Grade cartográfica sutil */}
              {[80, 160, 240].map((gy) => (
                <line
                  key={`gy-${gy}`}
                  x1="0"
                  y1={gy}
                  x2="600"
                  y2={gy}
                  stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(20,33,61,0.06)'}
                  strokeDasharray="4 4"
                />
              ))}
              {[150, 300, 450].map((gx) => (
                <line
                  key={`gx-${gx}`}
                  x1={gx}
                  y1="0"
                  x2={gx}
                  y2="320"
                  stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(20,33,61,0.06)'}
                  strokeDasharray="4 4"
                />
              ))}
              {/* Rio Jundiá / Rio das Ostras */}
              <polyline
                points={jundiaRiverPoints}
                fill="none"
                stroke={isDark ? '#38BDF8' : '#0284C7'}
                strokeWidth="2.5"
                strokeOpacity="0.65"
              />
              {/* Rodovia Amaral Peixoto (RJ-106) e BR-101 */}
              <polyline
                points={rodoviaPoints}
                fill="none"
                stroke={isDark ? '#94A3B8' : '#64748B'}
                strokeWidth="2"
                strokeDasharray="6 3"
              />
              <polyline
                points={br101Points}
                fill="none"
                stroke={isDark ? '#94A3B8' : '#64748B'}
                strokeWidth="2"
                strokeDasharray="3 3"
              />

              {/* Rótulos geográficos */}
              <text x="485" y="255" fontSize="11" fontWeight="700" fill={isDark ? '#7DD3FC' : '#0369A1'} opacity="0.85">
                Oceano Atlântico
              </text>
              <text x="120" y="55" fontSize="9.5" fontFamily="monospace" fill={isDark ? '#CBD5E1' : '#475569'}>
                Rocha Leão / BR-101
              </text>
              <text x="275" y="138" fontSize="9.5" fontFamily="monospace" fill={isDark ? '#CBD5E1' : '#475569'}>
                RJ-106 (Amaral Peixoto)
              </text>
              <text x="392" y="198" fontSize="9.5" fontFamily="monospace" fill={isDark ? '#CBD5E1' : '#475569'}>
                Costazul / Centro
              </text>
              <text x="495" y="92" fontSize="9.5" fontFamily="monospace" fill={isDark ? '#CBD5E1' : '#475569'}>
                Mar do Norte
              </text>

              {/* Marcadores das estações */}
              {mappableStations.map((st) => {
                const [px, py] = projectGeoToSvg(Number(st.lat), Number(st.lon));
                const isSel = selectedStaticStation?.codigo === st.codigo;
                const icLbl = st.ic_c !== null && Number.isFinite(st.ic_c) ? `${st.ic_c.toFixed(1)}°` : '—';
                return (
                  <g
                    key={st.codigo}
                    transform={`translate(${px}, ${py})`}
                    className="cursor-pointer"
                    onClick={() => setSelectedStaticCode(st.codigo)}
                  >
                    <circle
                      r={isSel ? 19 : 15}
                      fill={st.cor_hex}
                      stroke={isSel ? '#FF8244' : '#FFFFFF'}
                      strokeWidth={isSel ? 3 : 2}
                    />
                    <text
                      y="3.5"
                      textAnchor="middle"
                      fontSize="10"
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight="800"
                      fill="#FFFFFF"
                    >
                      {icLbl}
                    </text>
                    <text
                      y="26"
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="700"
                      fill={isDark ? '#FFFFFF' : '#14213D'}
                    >
                      {st.nome.replace(/^Estação\s+/i, '').slice(0, 14)}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          <div className="lg:col-span-4 rounded-xl bg-white dark:bg-[#14213D] border border-[#E5E5E5] dark:border-[#233354] p-4 flex flex-col justify-between gap-3 text-xs">
            {selectedStaticStation ? (
              <>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-sm font-bold text-[#14213D] dark:text-white">
                      {selectedStaticStation.nome}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-[#E5E5E5]/70">
                      {selectedStaticStation.codigo}
                    </span>
                  </div>
                  <div
                    className="px-2.5 py-1 rounded-md text-center font-bold text-white text-[11px]"
                    style={{ backgroundColor: selectedStaticStation.cor_hex }}
                  >
                    {selectedStaticStation.faixa}
                  </div>
                  <div className="space-y-1.5 pt-2 font-mono text-[11.5px]">
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70">Temperatura:</span>
                      <strong className="text-[#14213D] dark:text-white">
                        {selectedStaticStation.temp_c != null ? `${selectedStaticStation.temp_c.toFixed(1)}°C` : 'sem dado'}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70">Umidade:</span>
                      <strong className="text-[#14213D] dark:text-white">
                        {selectedStaticStation.ur_pct != null ? `${selectedStaticStation.ur_pct}%` : 'sem dado'}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70">Sensação · site (Steadman):</span>
                      <strong className="text-[#C2410C] dark:text-[#FFA06B]">
                        {selectedStaticStation.sensacao_c != null ? `${selectedStaticStation.sensacao_c.toFixed(1)}°C` : 'sem dado'}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70">Índice de Calor · site (NOAA):</span>
                      <strong style={{ color: selectedStaticStation.cor_hex }}>
                        {selectedStaticStation.ic_c != null ? `${selectedStaticStation.ic_c.toFixed(1)}°C` : 'sem dado'}
                      </strong>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-500 dark:text-[#E5E5E5]/70">Feels Like · estação (WU):</span>
                      <strong className="text-blue-700 dark:text-blue-300">
                        {selectedStaticStation.feels_like_wu_c != null
                          ? `${selectedStaticStation.feels_like_wu_c.toFixed(1)}°C`
                          : 'sem dado'}
                      </strong>
                    </div>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-[#E5E5E5]/65 border-t border-[#E5E5E5] dark:border-[#233354] pt-2">
                  Última leitura: {(selectedStaticStation.ultima_leitura || '').slice(11, 16) || selectedStaticStation.ultima_leitura || '—'}
                </div>
              </>
            ) : (
              <div className="text-slate-500 dark:text-[#E5E5E5]/70">Selecione uma estação no mapa.</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
