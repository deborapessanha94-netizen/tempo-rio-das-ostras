import type { HourlyPoint } from '../components/HourlyChart';
import type { BoletimMetadata, BoletimTurnoRow, GlobalNwpDataset, OpenMeteoData } from './siteData';

export const SHIFT_HOURLY_WEIGHTS: Record<string, number[]> = {
  Madrugada: [0.10, 0.15, 0.25, 0.25, 0.15, 0.10],
  'Manhã': [0.10, 0.10, 0.15, 0.20, 0.25, 0.20],
  Tarde: [0.08, 0.12, 0.25, 0.30, 0.15, 0.10],
  Noite: [0.25, 0.30, 0.20, 0.15, 0.07, 0.03],
};

function round1(val: number): number {
  return Math.round(val * 10) / 10;
}

/** Distributes a millimeter total into integer tenths matching `weights` so the hourly sum equals `totalMm`. */
export function distributeTenthsExact(totalMm: number, rawWeights: number[]): number[] {
  const n = rawWeights.length;
  if (n === 0) return [];
  const targetTenths = Math.max(0, Math.round((Number(totalMm) || 0) * 10));
  if (targetTenths === 0) return new Array(n).fill(0);

  const weights = rawWeights.map((w) => (Number.isFinite(w) && w > 0 ? w : 0));
  const sumW = weights.reduce((a, b) => a + b, 0);
  const effectiveWeights = sumW > 0 ? weights : new Array(n).fill(1);
  const effectiveSum = effectiveWeights.reduce((a, b) => a + b, 0);

  const floors: number[] = [];
  const remainders: Array<{ idx: number; frac: number; w: number }> = [];
  let allocated = 0;

  for (let i = 0; i < n; i++) {
    const exact = (targetTenths * effectiveWeights[i]) / effectiveSum;
    const f = Math.floor(exact);
    floors.push(f);
    allocated += f;
    remainders.push({ idx: i, frac: exact - f, w: effectiveWeights[i] });
  }

  let rem = targetTenths - allocated;
  remainders.sort((a, b) => {
    if (Math.abs(b.frac - a.frac) > 1e-9) return b.frac - a.frac;
    return b.w - a.w;
  });

  for (let i = 0; i < remainders.length && rem > 0; i++) {
    floors[remainders[i].idx] += 1;
    rem -= 1;
  }

  return floors.map((t) => t / 10);
}

/** Parses `[min, max]` pairs such as `"17° a 24°C"` or `"70% a 90%"`. */
export function parsePairRange(txt: unknown): [number, number] | null {
  const s = String(txt ?? '').trim();
  if (!s) return null;
  const m = s.match(/(-?\d+(?:[.,]\d+)?)\D+(-?\d+(?:[.,]\d+)?)/);
  if (!m) return null;
  const a = Number(m[1].replace(',', '.'));
  const b = Number(m[2].replace(',', '.'));
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return a <= b ? [a, b] : [b, a];
}

/** Extracts the peak gust (km/h) from strings such as `"Fraco · Rajadas 53 km/h (Moderadas)"`. */
export function parsePeakGust(txt: unknown): number | null {
  const s = String(txt ?? '').trim();
  if (!s) return null;
  const m = s.match(/rajadas?\s*(?:de\s*)?(?:at[ée]\s*)?(\d+(?:[.,]\d+)?)/i);
  if (!m) return null;
  const v = Number(m[1].replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

/** Linearly scales a daily curve onto `[targetMin, targetMax]`, preserving shape and pinning extrema. */
export function scaleDayCurveAffinely(
  rawValues: number[],
  targetMin: number,
  targetMax: number,
  decimals: 0 | 1
): number[] {
  const n = rawValues.length;
  if (n === 0) return [];
  const lo = Math.min(targetMin, targetMax);
  const hi = Math.max(targetMin, targetMax);
  const factor = decimals === 0 ? 1 : 10;
  const roundFn = (x: number) => Math.round(x * factor) / factor;

  let minIdx = 0;
  let maxIdx = 0;
  for (let i = 1; i < n; i++) {
    if (rawValues[i] < rawValues[minIdx]) minIdx = i;
    if (rawValues[i] > rawValues[maxIdx]) maxIdx = i;
  }
  const rawMin = rawValues[minIdx];
  const rawMax = rawValues[maxIdx];
  const rawSpan = rawMax - rawMin;

  if (rawSpan < 0.05) {
    const mid = roundFn((lo + hi) / 2);
    const out = new Array(n).fill(mid);
    out[0] = roundFn(lo);
    if (n > 1) out[Math.floor(n / 2)] = roundFn(hi);
    return out;
  }

  const out = rawValues.map((v) => {
    const frac = (v - rawMin) / rawSpan;
    return roundFn(lo + frac * (hi - lo));
  });
  out[minIdx] = roundFn(lo);
  if (maxIdx !== minIdx) out[maxIdx] = roundFn(hi);
  return out;
}

function resolveShiftName(hourNum: number): { name: string; idxInShift: number } {
  if (hourNum >= 18) return { name: 'Noite', idxInShift: hourNum - 18 };
  if (hourNum >= 12) return { name: 'Tarde', idxInShift: hourNum - 12 };
  if (hourNum >= 6) return { name: 'Manhã', idxInShift: hourNum - 6 };
  return { name: 'Madrugada', idxInShift: hourNum };
}

function getDayTargets(
  dateIso: string,
  boletimMeta: BoletimMetadata | null | undefined,
  dayTurns: BoletimTurnoRow[]
) {
  const diasResumo = boletimMeta?.dias_resumo ?? [];
  const [yy, mm, dd] = dateIso.split('-');
  const dateBr = `${dd}/${mm}/${yy}`;
  const card = diasResumo.find(
    (d: any) => d?.data_iso === dateIso || String(d?.dia || '').includes(dateBr)
  );

  const prevDia = (boletimMeta as any)?.analise_precipitacao_multifonte?.previsto_por_dia?.find(
    (p: any) => p.data_iso === dateIso
  );

  // Temperature range
  const cardTempRange = parsePairRange(card?.pilares?.temp?.val);
  const turnTMin = dayTurns.length ? Math.min(...dayTurns.map((t) => Number(t.temp_min))) : null;
  const turnTMax = dayTurns.length ? Math.max(...dayTurns.map((t) => Number(t.temp_max))) : null;
  const tempRange: [number, number] | null =
    cardTempRange ??
    (turnTMin !== null && turnTMax !== null && Number.isFinite(turnTMin) && Number.isFinite(turnTMax)
      ? [turnTMin, turnTMax]
      : null);

  // Sensacao range
  const cAny = card as any;
  const cardSensRange =
    typeof cAny?.sensacao_min === 'number' && typeof cAny?.sensacao_max === 'number'
      ? ([cAny.sensacao_min, cAny.sensacao_max] as [number, number])
      : parsePairRange(cAny?.sensacao_faixa ?? card?.pilares?.sensacao?.val);
  const turnSens = dayTurns.map((t) => Number(t.sensacao_termica)).filter((v) => Number.isFinite(v));
  const sensRange: [number, number] | null =
    cardSensRange ?? (turnSens.length ? [Math.min(...turnSens), Math.max(...turnSens)] : null);

  // Humidity range
  const cardRhRange = parsePairRange(card?.pilares?.umid?.val);
  const turnUMin = dayTurns.length ? Math.min(...dayTurns.map((t) => Number(t.umid_min))) : null;
  const turnUMax = dayTurns.length ? Math.max(...dayTurns.map((t) => Number(t.umid_max))) : null;
  const rhRange: [number, number] | null =
    cardRhRange ??
    (turnUMin !== null && turnUMax !== null && Number.isFinite(turnUMin) && Number.isFinite(turnUMax)
      ? [turnUMin, turnUMax]
      : null);

  // Pressure daily mean from turns
  const turnPress = dayTurns.map((t) => Number(t.pressao_hpa)).filter((v) => Number.isFinite(v) && v > 900);
  const targetPressMean = turnPress.length
    ? turnPress.reduce((a, b) => a + b, 0) / turnPress.length
    : null;

  // Gust max & sustained cap
  const cardGust = parsePeakGust(card?.pilares?.vento?.val);
  const turnGustMax = dayTurns.length ? Math.max(...dayTurns.map((t) => Number(t.rajada_max ?? 0))) : null;
  const targetGustMax =
    cardGust !== null
      ? cardGust
      : turnGustMax !== null && turnGustMax > 0
        ? turnGustMax
        : null;

  // Daily rain total & probability
  const turnRainSum = dayTurns.length
    ? round1(dayTurns.reduce((a, t) => a + Math.max(0, Number(t.chuva_media ?? 0)), 0))
    : null;
  const dayRainMm =
    prevDia?.chuva_media_modelos_mm !== undefined && prevDia?.chuva_media_modelos_mm !== null
      ? round1(Math.max(0, Number(prevDia.chuva_media_modelos_mm)))
      : turnRainSum;
  const dayProbPct =
    prevDia?.chuva_prob_pct !== undefined && prevDia?.chuva_prob_pct !== null
      ? Math.round(Number(prevDia.chuva_prob_pct))
      : prevDia?.probabilistico?.probabilidade_pct !== undefined
        ? Math.round(Number(prevDia.probabilistico.probabilidade_pct))
        : dayTurns.length
          ? Math.max(...dayTurns.map((t) => Number(t.chuva_prob ?? 0)))
          : 0;

  return {
    card,
    prevDia,
    tempRange,
    sensRange,
    rhRange,
    targetPressMean,
    targetGustMax,
    dayRainMm,
    dayProbPct,
  };
}

/** Harmonizes `openMeteo.hourly` arrays (temp, apparent, wind, gust, dir, humidity, pressure) to official boletim consensus. */
export function calibrateOpenMeteoHourlyToBoletim(
  openMeteo: OpenMeteoData | null,
  boletimMeta: BoletimMetadata | null | undefined,
  boletimOficial: BoletimTurnoRow[] | null | undefined,
  liveGlobalNwp?: GlobalNwpDataset | null
): OpenMeteoData | null {
  if (!openMeteo?.hourly?.time?.length) return openMeteo;

  const hTimes = openMeteo.hourly.time;
  const gH = liveGlobalNwp?.hourly;
  const gIdxMap = new Map<string, number>();
  (gH?.time || []).forEach((tk, gi) => gIdxMap.set(tk.slice(0, 13), gi));
  const backendVentoMap: Record<string, { vel_kmh?: number; rajada_kmh?: number; dir_graus?: number }> =
    (boletimMeta as any)?.analise_precipitacao_multifonte?.perfil_horario_oficial_vento || {};

  const wArr = [...openMeteo.hourly.wind_speed_10m];
  const gArr = [...(openMeteo.hourly.wind_gusts_10m || new Array(hTimes.length).fill(0))];
  const dArr = [...openMeteo.hourly.wind_direction_10m];
  const tArr = [...openMeteo.hourly.temperature_2m];
  const aArr = [...(openMeteo.hourly.apparent_temperature || openMeteo.hourly.temperature_2m)];
  const rhArr = [...openMeteo.hourly.relative_humidity_2m];
  const pArr = [...openMeteo.hourly.surface_pressure];

  // Step 1: Multi-model hourly blending (Global NWP + Backend perfil_horario_oficial_vento)
  for (let i = 0; i < hTimes.length; i++) {
    const hk = hTimes[i].slice(0, 13);
    const gi = gIdxMap.get(hk);
    const bv = backendVentoMap[hk];

    const wCand: Array<[number, number]> = [];
    const gCand: Array<[number, number]> = [];
    const dCand: Array<[number, number]> = [];
    const tCand: Array<[number, number]> = [];
    const aCand: Array<[number, number]> = [];

    if (tArr[i] != null && Number.isFinite(tArr[i])) tCand.push([Number(tArr[i]), 0.30]);
    if (aArr[i] != null && Number.isFinite(aArr[i])) aCand.push([Number(aArr[i]), 0.30]);

    if (gi !== undefined && gH) {
      const add = (cand: Array<[number, number]>, v: number | null | undefined, wt: number) => {
        if (v != null && Number.isFinite(v)) cand.push([Number(v), wt]);
      };
      add(tCand, gH.temperature_2m_ecmwf_ifs?.[gi], 0.35);
      add(tCand, gH.temperature_2m_icon_global?.[gi], 0.20);
      add(tCand, gH.temperature_2m_gfs_seamless?.[gi], 0.15);

      add(aCand, gH.apparent_temperature_ecmwf_ifs?.[gi], 0.35);
      add(aCand, gH.apparent_temperature_icon_global?.[gi], 0.20);
      add(aCand, gH.apparent_temperature_gfs_seamless?.[gi], 0.15);

      add(wCand, gH.wind_speed_10m_ecmwf_ifs?.[gi], 0.28);
      if (gH.wind_speed_10m_ecmwf_ifs?.[gi] == null && wArr[i] != null) wCand.push([Number(wArr[i]), 0.28]);
      add(wCand, gH.wind_speed_10m_icon_global?.[gi], 0.24);
      add(wCand, gH.wind_speed_10m_gfs_seamless?.[gi], 0.22);

      add(gCand, gH.wind_gusts_10m_ecmwf_ifs?.[gi], 0.45);
      if (gH.wind_gusts_10m_ecmwf_ifs?.[gi] == null && gArr[i] != null) gCand.push([Number(gArr[i]), 0.45]);
      add(gCand, gH.wind_gusts_10m_icon_global?.[gi], 0.35);
      add(gCand, gH.wind_gusts_10m_gfs_seamless?.[gi], 0.20);

      add(dCand, gH.wind_direction_10m_ecmwf_ifs?.[gi], 0.40);
      if (gH.wind_direction_10m_ecmwf_ifs?.[gi] == null && dArr[i] != null) dCand.push([Number(dArr[i]), 0.40]);
      add(dCand, gH.wind_direction_10m_icon_global?.[gi], 0.35);
      add(dCand, gH.wind_direction_10m_gfs_seamless?.[gi], 0.25);
    }

    if (bv?.vel_kmh != null && Number.isFinite(bv.vel_kmh)) wCand.push([Number(bv.vel_kmh), 0.30]);
    if (bv?.rajada_kmh != null && Number.isFinite(bv.rajada_kmh)) gCand.push([Number(bv.rajada_kmh), 0.30]);
    if (bv?.dir_graus != null && Number.isFinite(bv.dir_graus)) dCand.push([Number(bv.dir_graus), 0.35]);

    const avgWeighted = (arr: Array<[number, number]>) => {
      const den = arr.reduce((s, p) => s + p[1], 0);
      return den > 0 ? arr.reduce((s, p) => s + p[0] * p[1], 0) / den : null;
    };

    const tAvg = avgWeighted(tCand);
    if (tAvg !== null) tArr[i] = round1(tAvg);
    const aAvg = avgWeighted(aCand);
    if (aAvg !== null) aArr[i] = round1(aAvg);

    const wAvg = avgWeighted(wCand);
    if (wAvg !== null) wArr[i] = round1(wAvg);

    const gAvg = avgWeighted(gCand);
    if (gAvg !== null) gArr[i] = round1(Math.max(gAvg, (wArr[i] || 0) * 1.2));
    else if (gArr[i] == null || !Number.isFinite(gArr[i])) gArr[i] = round1((wArr[i] || 0) * 1.4);

    if (dCand.length) {
      let sx = 0;
      let cx = 0;
      for (const [deg, wt] of dCand) {
        const rad = (deg * Math.PI) / 180;
        sx += Math.sin(rad) * wt;
        cx += Math.cos(rad) * wt;
      }
      dArr[i] = Math.round((((Math.atan2(sx, cx) * 180) / Math.PI) + 360) % 360);
    }
  }

  // Step 2: Group indices by dateIso and calibrate each day's curves to official forecast card & bulletin turns
  const dayIndicesMap = new Map<string, number[]>();
  for (let i = 0; i < hTimes.length; i++) {
    const dIso = hTimes[i].slice(0, 10);
    if (!dayIndicesMap.has(dIso)) dayIndicesMap.set(dIso, []);
    dayIndicesMap.get(dIso)!.push(i);
  }

  const orderedDates = Array.from(dayIndicesMap.keys());
  orderedDates.forEach((dIso) => {
    const idxs = dayIndicesMap.get(dIso)!;
    const dayTurns = (boletimOficial || []).filter((b) => b.data_iso === dIso);
    const targets = getDayTargets(dIso, boletimMeta, dayTurns);

    if (targets.tempRange) {
      const scaledT = scaleDayCurveAffinely(
        idxs.map((idx) => Number(tArr[idx] ?? 22)),
        targets.tempRange[0],
        targets.tempRange[1],
        1
      );
      idxs.forEach((idx, k) => {
        tArr[idx] = scaledT[k];
      });
    }

    if (targets.sensRange) {
      const scaledA = scaleDayCurveAffinely(
        idxs.map((idx) => Number(aArr[idx] ?? tArr[idx] ?? 22)),
        targets.sensRange[0],
        targets.sensRange[1],
        1
      );
      idxs.forEach((idx, k) => {
        aArr[idx] = scaledA[k];
      });
    }

    if (targets.rhRange) {
      const scaledRh = scaleDayCurveAffinely(
        idxs.map((idx) => Number(rhArr[idx] ?? 75)),
        targets.rhRange[0],
        targets.rhRange[1],
        0
      );
      idxs.forEach((idx, k) => {
        rhArr[idx] = Math.max(10, Math.min(100, scaledRh[k]));
      });
    }

    if (targets.targetPressMean !== null) {
      const rawMeanP = idxs.reduce((acc, idx) => acc + Number(pArr[idx] ?? 1015), 0) / idxs.length;
      const deltaP = targets.targetPressMean - rawMeanP;
      idxs.forEach((idx) => {
        pArr[idx] = round1(Number(pArr[idx] ?? 1015) + deltaP);
      });
    }

    // Wind & gusts: calibrate per turn (when boletimOficial exists) then guarantee daily peak matches card Rajadas
    if (dayTurns.length > 0) {
      for (const turn of dayTurns) {
        const turnName = turn.turno || turn.turno_label || '';
        const turnIdxs = idxs.filter((idx) => {
          const hr = parseInt(hTimes[idx].slice(11, 13) || '0', 10);
          return resolveShiftName(hr).name === turnName;
        });
        if (turnIdxs.length === 0) continue;

        const targetTurnGust = Number(turn.rajada_max ?? 0);
        const rawTurnGustMax = Math.max(...turnIdxs.map((idx) => Number(gArr[idx] ?? 0)));
        if (targetTurnGust > 0 && rawTurnGustMax > 0) {
          const ratio = targetTurnGust / rawTurnGustMax;
          turnIdxs.forEach((idx) => {
            gArr[idx] = round1(Math.max(Number(wArr[idx] ?? 0), Number(gArr[idx] ?? 0) * ratio));
          });
        }

        const targetTurnWindMax = Number(turn.vento_vel_max ?? 0);
        const rawTurnWindMax = Math.max(...turnIdxs.map((idx) => Number(wArr[idx] ?? 0)));
        if (targetTurnWindMax > 0 && rawTurnWindMax > targetTurnWindMax * 1.15) {
          const wRatio = targetTurnWindMax / rawTurnWindMax;
          turnIdxs.forEach((idx) => {
            wArr[idx] = round1(Number(wArr[idx] ?? 0) * wRatio);
          });
        }
      }
    }

    if (targets.targetGustMax !== null && targets.targetGustMax > 0) {
      let peakIdx = idxs[0];
      for (const idx of idxs) {
        if (Number(gArr[idx] ?? 0) > Number(gArr[peakIdx] ?? 0)) peakIdx = idx;
      }
      const rawDayGustMax = Number(gArr[peakIdx] ?? 0);
      if (rawDayGustMax > 0 && Math.abs(rawDayGustMax - targets.targetGustMax) > 0.4) {
        const ratio = targets.targetGustMax / rawDayGustMax;
        idxs.forEach((idx) => {
          gArr[idx] = round1(Math.max(Number(wArr[idx] ?? 0), Number(gArr[idx] ?? 0) * ratio));
        });
        gArr[peakIdx] = round1(Math.max(targets.targetGustMax, Number(wArr[peakIdx] ?? 0)));
      }
    }
  });

  return {
    ...openMeteo,
    hourly: {
      ...openMeteo.hourly,
      temperature_2m: tArr,
      apparent_temperature: aArr,
      relative_humidity_2m: rhArr,
      surface_pressure: pArr,
      wind_speed_10m: wArr,
      wind_gusts_10m: gArr,
      wind_direction_10m: dArr,
    },
  };
}

/** Builds `HourlyPoint[]` whose daily totals, rain probs, temperatures, gusts and humidity match official cards/turns. */
export function buildHarmonizedHourlyPoints(
  openMeteo: OpenMeteoData | null,
  boletimOficial: BoletimTurnoRow[] | null | undefined,
  boletimMeta: BoletimMetadata | null | undefined,
  degToCompass: (deg: number) => string,
  formatDateBr: (iso: string) => string
): { hourlyPoints: HourlyPoint[]; allHourlyPoints: HourlyPoint[]; chartDayOptions: string[] } {
  const calibrated = calibrateOpenMeteoHourlyToBoletim(openMeteo, boletimMeta, boletimOficial);
  if (!calibrated?.hourly?.time?.length) {
    return { hourlyPoints: [], allHourlyPoints: [], chartDayOptions: [] };
  }

  const h = calibrated.hourly;
  const officialHourlyMap: Record<string, number> =
    (boletimMeta as any)?.analise_precipitacao_multifonte?.perfil_horario_oficial_chuva || {};

  // Group time indices by dateIso to guarantee exact sum alignment for every turn and day
  const dayIndicesMap = new Map<string, number[]>();
  h.time.forEach((t, i) => {
    const dIso = t.slice(0, 10);
    if (!dayIndicesMap.has(dIso)) dayIndicesMap.set(dIso, []);
    dayIndicesMap.get(dIso)!.push(i);
  });

  const rainByIdx = new Array<number>(h.time.length).fill(0);
  const probByIdx = new Array<number>(h.time.length).fill(0);

  const orderedDates = Array.from(dayIndicesMap.keys());
  orderedDates.forEach((dateIso) => {
    const idxs = dayIndicesMap.get(dateIso)!;
    const dayTurns = (boletimOficial || []).filter((b) => b.data_iso === dateIso);
    const targets = getDayTargets(dateIso, boletimMeta, dayTurns);

    if (dayTurns.length > 0) {
      // Days 0..3: exact tenths distribution within each 6h turn matching turn.chuva_media & turn.chuva_prob
      for (const shiftName of ['Madrugada', 'Manhã', 'Tarde', 'Noite']) {
        const turnIdxs = idxs.filter((idx) => {
          const hr = parseInt(h.time[idx].slice(11, 13) || '0', 10);
          return resolveShiftName(hr).name === shiftName;
        });
        if (turnIdxs.length === 0) continue;

        const shiftRow = dayTurns.find((b) => b.turno === shiftName || b.turno_label === shiftName);
        const turnTargetMm = Math.max(0, Number(shiftRow?.chuva_media ?? 0));
        const turnProb =
          shiftRow && typeof shiftRow.chuva_prob === 'number'
            ? Math.round(shiftRow.chuva_prob)
            : targets.dayProbPct;

        const offSum = turnIdxs.reduce((a, idx) => a + Number(officialHourlyMap[h.time[idx].slice(0, 13)] ?? 0), 0);
        const finalWeights =
          offSum > 0.01
            ? turnIdxs.map((idx) => Math.max(0, Number(officialHourlyMap[h.time[idx].slice(0, 13)] ?? 0)))
            : turnIdxs.map((idx) => {
                const hr = parseInt(h.time[idx].slice(11, 13) || '0', 10);
                const { idxInShift } = resolveShiftName(hr);
                return SHIFT_HOURLY_WEIGHTS[shiftName]?.[idxInShift] ?? 1 / 6;
              });

        const distributed = distributeTenthsExact(turnTargetMm, finalWeights);
        turnIdxs.forEach((idx, k) => {
          rainByIdx[idx] = distributed[k];
          probByIdx[idx] = turnProb;
        });
      }
    } else {
      // Days 4..7: exact tenths distribution across all 24h matching prevDia.chuva_media_modelos_mm
      const dayTargetMm = Math.max(0, Number(targets.dayRainMm ?? 0));
      const offWeights = idxs.map((idx) => Math.max(0, Number(officialHourlyMap[h.time[idx].slice(0, 13)] ?? 0)));
      const offDaySum = offWeights.reduce((a, b) => a + b, 0);
      const fallback24Weights = idxs.map((idx) => {
        const hr = parseInt(h.time[idx].slice(11, 13) || '0', 10);
        const { name, idxInShift } = resolveShiftName(hr);
        const shiftBias = name === 'Tarde' ? 1.4 : name === 'Noite' ? 1.15 : name === 'Manhã' ? 0.75 : 0.6;
        return (SHIFT_HOURLY_WEIGHTS[name]?.[idxInShift] ?? 1 / 6) * shiftBias;
      });
      const distributedDay = distributeTenthsExact(
        dayTargetMm,
        offDaySum > 0.01 ? offWeights : fallback24Weights
      );
      idxs.forEach((idx, k) => {
        rainByIdx[idx] = distributedDay[k];
        const peakHour = distributedDay[k] > 0 || dayTargetMm === 0;
        probByIdx[idx] = peakHour ? targets.dayProbPct : Math.max(5, Math.round(targets.dayProbPct * 0.7));
      });
    }
  });

  const allPts: HourlyPoint[] = h.time.map((t, i) => {
    const [datePart, hourPart] = t.split('T');
    const windVal = Number(h.wind_speed_10m[i] ?? 0);
    const gustRaw = h.wind_gusts_10m?.[i];
    const windGustVal =
      typeof gustRaw === 'number' && Number.isFinite(gustRaw)
        ? Math.max(windVal, gustRaw)
        : Math.round(windVal * 1.45);
    const tempVal = Number(h.temperature_2m[i] ?? 0);
    const apparentRaw = h.apparent_temperature?.[i];
    const apparentVal =
      typeof apparentRaw === 'number' && Number.isFinite(apparentRaw) ? Number(apparentRaw) : tempVal;

    return {
      hour: hourPart || t,
      dayLabel: formatDateBr(datePart),
      temp: tempVal,
      apparentTemp: apparentVal,
      rainMm: rainByIdx[i],
      rainProb: probByIdx[i],
      windKmh: windVal,
      windGustKmh: windGustVal,
      windDir: degToCompass(Number(h.wind_direction_10m[i] ?? 0)),
      pressureHpa: Number(h.surface_pressure[i] ?? 1015),
      humidity: Number(h.relative_humidity_2m[i] ?? 75),
    };
  });

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
  }).formatToParts(new Date());
  const getP = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const hh = getP('hour') === '24' ? '00' : getP('hour');
  const nowBrtHour = `${getP('year')}-${getP('month')}-${getP('day')}T${hh}`;
  const startIdx = Math.max(0, h.time.findIndex((t) => t >= nowBrtHour));
  const forwardPts = allPts.slice(startIdx, startIdx + 192);
  const days = Array.from(new Set(allPts.map((p) => p.dayLabel)));

  return { hourlyPoints: forwardPts, allHourlyPoints: allPts, chartDayOptions: days };
}
