import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildHeatStationBreakdownRows,
  HEAT_METHODOLOGY_SIMPLE_NOTE,
} from '../src/services/heatStationTransparency.ts';
import { recomputeLiveHeatIndices } from '../src/services/heatIndex.ts';

const NOW_22_12_MS = Date.parse('2026-12-22T16:37:00-03:00');

function makeReal22DecHeatDataset() {
  return {
    atualizacao_brt: '22/12/2026 16:37',
    atualizacao_utc: '2026-12-22T19:37:00Z',
    agora: {
      ic_rede_c: 41.5,
      temp_rede_c: 32.0,
      ur_rede_pct: 73,
      sensacao_rede_c: 38.3,
      faixa_instantanea: { faixa: 'Muito Alto · COR (40–44°C)', cor: '#DC2626' },
      cor_nivel: 'NC4',
      cor_nivel_num: 4,
      cor_nome: 'Calor 4 — Calor Muito Alto',
      cor_hex: '#EA580C',
      cor_criterio: '',
      cor_acao: '',
      ic_pico_hoje_c: 46.4,
      hora_pico_hoje: '14:04',
      maior_pico_hoje: {
        ic_max_c: 46.4,
        hora: '14:04',
        horario_brt: '22/12/2026 14:04 BRT',
        horario_utc: '2026-12-22T17:04:00Z',
        codigo: 'IRIODA6',
        nome: 'Escola Jacinto (Costazul)',
        temp_c: 33.2,
        ur_pct: 75,
        vento_kmh: 5.5,
        temp_max_c: 34.0,
        feels_like_wu_max_hoje: 46.6,
        metodo: 'Índice de Calor NOAA/Rothfusz (sombra e vento fraco)',
        fonte: 'Estação local (PWS) + cálculo NOAA/NWS',
        qc_status: 'ok',
        aprovado_qc: true,
        faixa: 'Extremo · COR (> 44°C)',
        cor_hex: '#991B1B',
      },
      pico_sinalizado_excluido: {
        ic_max_c: 52.0,
        hora: '10:14',
        codigo: 'IRIODA16',
        nome: 'Cantagalo',
        temp_c: 36.1,
        ur_pct: 66,
        feels_like_wu_max_hoje: 52.8,
        qc_status: 'divergente',
        aprovado_qc: false,
        faixa: 'Extremo · COR (> 44°C)',
        cor_hex: '#991B1B',
      },
      horas_ge_36_hoje: 6,
      dias_consecutivos_36: 3,
      estacoes_tempo_real: [
        {
          codigo: 'IRIODA6',
          nome: 'Escola Jacinto (Costazul)',
          online: true,
          temp_c: 32.0,
          ur_pct: 73,
          vento_kmh: 5.5,
          sensacao_c: 38.3,
          feels_like_wu_c: 41.5,
          feels_like_wu_max_hoje: 46.6,
          feels_like_wu_fonte: 'Weather Underground (PWS)',
          feels_like_wu_sinalizado: false,
          ic_c: 41.5,
          ic_max_hoje: 46.4,
          hora_ic_max_hoje: '14:04',
          temp_max_hoje: 34.0,
          hora_temp_max_hoje: '14:24',
          faixa: 'Muito Alto · COR (40–44°C)',
          cor_hex: '#DC2626',
          cor_pico_hoje: '#991B1B',
          ultima_leitura: '2026-12-22 16:26:43',
          horario_leitura_brt: '22/12/2026 16:26 BRT',
          horario_leitura_utc: '2026-12-22T19:26:43Z',
          idade_minutos: 10.3,
          aprovada_qc: true,
          qc: {
            codigo: 'IRIODA6',
            nome: 'Escola Jacinto (Costazul)',
            status: 'ok',
            status_label: 'Aprovada',
            aprovada: true,
            pode_comandar_pico: true,
            motivo: 'Leitura coerente com estações vizinhas e referência municipal.',
          },
        },
        {
          codigo: 'IRIODA17',
          nome: 'Praia da Tartaruga',
          online: true,
          temp_c: 31.1,
          ur_pct: 72,
          vento_kmh: 8.3,
          sensacao_c: 36.2,
          feels_like_wu_c: 38.5,
          feels_like_wu_max_hoje: 41.2,
          feels_like_wu_fonte: 'Weather Underground (PWS)',
          feels_like_wu_sinalizado: false,
          ic_c: 38.5,
          ic_max_hoje: 40.8,
          hora_ic_max_hoje: '14:39',
          temp_max_hoje: 32.1,
          hora_temp_max_hoje: '14:34',
          faixa: 'Alto · COR (36–40°C)',
          cor_hex: '#EA580C',
          cor_pico_hoje: '#DC2626',
          ultima_leitura: '2026-12-22 16:25:31',
          horario_leitura_brt: '22/12/2026 16:25 BRT',
          horario_leitura_utc: '2026-12-22T19:25:31Z',
          idade_minutos: 11.5,
          aprovada_qc: true,
          qc: {
            codigo: 'IRIODA17',
            nome: 'Praia da Tartaruga',
            status: 'ok',
            status_label: 'Aprovada',
            aprovada: true,
            pode_comandar_pico: true,
            motivo: 'Leitura coerente com estações vizinhas.',
          },
        },
        {
          codigo: 'IRIODA16',
          nome: 'Cantagalo',
          online: true,
          temp_c: 33.2,
          ur_pct: 70,
          vento_kmh: 1.3,
          sensacao_c: 40.7,
          feels_like_wu_c: 44.2,
          feels_like_wu_max_hoje: 52.8,
          feels_like_wu_fonte: 'Weather Underground (PWS)',
          feels_like_wu_sinalizado: true,
          ic_c: 44.1,
          ic_max_hoje: 52.0,
          hora_ic_max_hoje: '10:14',
          temp_max_hoje: 36.7,
          hora_temp_max_hoje: '14:04',
          faixa: 'Extremo · COR (> 44°C)',
          cor_hex: '#991B1B',
          cor_pico_hoje: '#991B1B',
          ultima_leitura: '2026-12-22 16:26:33',
          horario_leitura_brt: '22/12/2026 16:26 BRT',
          horario_leitura_utc: '2026-12-22T19:26:33Z',
          idade_minutos: 10.5,
          aprovada_qc: false,
          qc: {
            codigo: 'IRIODA16',
            nome: 'Cantagalo',
            status: 'divergente',
            status_label: 'Divergente',
            aprovada: false,
            pode_comandar_pico: false,
            motivo: 'Divergência persistente ao longo do dia (+5.2°C às 10:00 frente às vizinhas).',
          },
        },
        {
          codigo: 'IRIODA15',
          nome: 'Rocha Leão / REBIO União',
          online: true,
          temp_c: 32.1,
          ur_pct: 69,
          vento_kmh: 1.8,
          sensacao_c: 38.6,
          feels_like_wu_c: 40.4,
          feels_like_wu_max_hoje: 52.8,
          feels_like_wu_fonte: 'Weather Underground (PWS)',
          feels_like_wu_sinalizado: true,
          ic_c: 40.3,
          ic_max_hoje: 51.0,
          hora_ic_max_hoje: '12:24',
          temp_max_hoje: 36.8,
          hora_temp_max_hoje: '12:24',
          faixa: 'Muito Alto · COR (40–44°C)',
          cor_hex: '#DC2626',
          cor_pico_hoje: '#991B1B',
          ultima_leitura: '2026-12-22 16:26:38',
          horario_leitura_brt: '22/12/2026 16:26 BRT',
          horario_leitura_utc: '2026-12-22T19:26:38Z',
          idade_minutos: 10.4,
          aprovada_qc: false,
          qc: {
            codigo: 'IRIODA15',
            nome: 'Rocha Leão / REBIO União',
            status: 'suspeita',
            status_label: 'Suspeita',
            aprovada: false,
            pode_comandar_pico: false,
            motivo: 'Aquecimento persistente em 3h do dia (+4.6°C frente às vizinhas).',
          },
        },
      ],
    },
    previsao_8dias_calor: [],
    cor_niveis_referencia: [],
  };
}

test('dados reais de 22/12/2026 discriminam estação x site, diferenças e impedem divergente de comandar o pico oficial', () => {
  const heat = makeReal22DecHeatDataset();
  const res = buildHeatStationBreakdownRows(heat, NOW_22_12_MS);

  assert.ok(HEAT_METHODOLOGY_SIMPLE_NOTE.includes('Weather Underground'));
  assert.ok(HEAT_METHODOLOGY_SIMPLE_NOTE.includes('NOAA'));
  assert.ok(HEAT_METHODOLOGY_SIMPLE_NOTE.includes('Steadman'));

  assert.equal(res.totalCount, 4);
  assert.equal(res.approvedCount, 2);
  assert.equal(res.flaggedCount, 2);
  assert.equal(res.offlineCount, 0);

  // Primeira linha deve ser a estação aprovada que comanda o pico oficial (IRIODA6)
  assert.equal(res.rows[0].codigo, 'IRIODA6');
  assert.equal(res.rows[0].comandaPicoOficial, true);
  assert.equal(res.rows[0].tempMaxDisplay, '34,0°C');
  assert.equal(res.rows[0].horaTempMaxBrt, '14:24 BRT');
  assert.equal(res.rows[0].feelsLikeWuDisplay, '46,6°C');
  assert.equal(res.rows[0].icMaxDisplay, '46,4°C');
  assert.equal(res.rows[0].horaIcMaxBrt, '14:04 BRT');
  assert.equal(res.rows[0].steadmanDisplay, '38,3°C');
  assert.equal(res.rows[0].diffWuMinusIcC, 0.2);
  assert.equal(res.rows[0].diffDisplay, '+0,2°C');
  assert.ok(res.rows[0].feelsLikeWuOrigem.includes('coletado da estação'));
  assert.ok(res.rows[0].icOrigem.includes('calculado pelo site'));
  assert.ok(res.rows[0].steadmanOrigem.includes('calculado pelo site'));

  // Praia da Tartaruga (IRIODA17)
  const tart = res.rows.find((r) => r.codigo === 'IRIODA17');
  assert.ok(tart);
  assert.equal(tart.diffWuMinusIcC, 0.4);
  assert.equal(tart.diffDisplay, '+0,4°C');

  // Cantagalo (IRIODA16) tem o maior valor bruto (52,8 / 52,0) mas NÃO pode comandar o pico oficial
  const cant = res.rows.find((r) => r.codigo === 'IRIODA16');
  assert.ok(cant);
  assert.equal(cant.feelsLikeWuDisplay, '52,8°C');
  assert.equal(cant.icMaxDisplay, '52,0°C');
  assert.equal(cant.diffWuMinusIcC, 0.8);
  assert.equal(cant.qcStatus, 'divergente');
  assert.equal(cant.aprovada, false);
  assert.equal(cant.comandaPicoOficial, false);

  // Rocha Leão (IRIODA15) sinalizada como suspeita com diferença +1,8°C
  const rl = res.rows.find((r) => r.codigo === 'IRIODA15');
  assert.ok(rl);
  assert.equal(rl.diffWuMinusIcC, 1.8);
  assert.equal(rl.qcStatus, 'suspeita');
  assert.equal(rl.comandaPicoOficial, false);
});

test('estação sem feels like exibe "sem dado" sem inventar valor nem copiar cálculo NOAA/Steadman', () => {
  const heat = makeReal22DecHeatDataset();
  heat.agora.estacoes_tempo_real[0].feels_like_wu_c = null;
  heat.agora.estacoes_tempo_real[0].feels_like_wu_max_hoje = null;

  const res = buildHeatStationBreakdownRows(heat, NOW_22_12_MS);
  const st = res.rows.find((r) => r.codigo === 'IRIODA6');
  assert.ok(st);
  assert.equal(st.feelsLikeWuDisplay, 'sem dado');
  assert.equal(st.feelsLikeWuAtualDisplay, null);
  assert.equal(st.diffWuMinusIcC, null);
  assert.equal(st.diffDisplay, 'sem dado');
  // Cálculo do site continua presente normalmente
  assert.equal(st.icMaxDisplay, '46,4°C');
  assert.equal(st.steadmanDisplay, '38,3°C');
});

test('estação offline e leitura velha (> 60 min) são marcadas explicitamente e nunca viram pico oficial', () => {
  const heat = makeReal22DecHeatDataset();
  // Adiciona estação offline sem leitura atual
  heat.agora.estacoes_tempo_real.push({
    codigo: 'IRIODA99',
    nome: 'Jardim Mariléa (Offline)',
    online: false,
    temp_c: null,
    ur_pct: null,
    sensacao_c: null,
    feels_like_wu_c: null,
    feels_like_wu_max_hoje: null,
    ic_c: null,
    ic_max_hoje: null,
    faixa: 'Estação offline',
    cor_hex: '#64748B',
    ultima_leitura: '2026-12-22 10:00:00',
    horario_leitura_brt: '22/12/2026 10:00 BRT',
    horario_leitura_utc: '2026-12-22T13:00:00Z',
    aprovada_qc: false,
    qc: {
      codigo: 'IRIODA99',
      nome: 'Jardim Mariléa (Offline)',
      status: 'offline',
      status_label: 'Offline',
      aprovada: false,
      pode_comandar_pico: false,
      motivo: 'Sem comunicação há mais de 6 horas.',
    },
  });

  // Marca leitura de IRIODA17 como velha (3h atrás)
  heat.agora.estacoes_tempo_real[1].horario_leitura_utc = '2026-12-22T16:00:00Z';
  heat.agora.estacoes_tempo_real[1].horario_leitura_brt = '22/12/2026 13:00 BRT';

  const res = buildHeatStationBreakdownRows(heat, NOW_22_12_MS);
  const off = res.rows.find((r) => r.codigo === 'IRIODA99');
  assert.ok(off);
  assert.equal(off.isOffline, true);
  assert.equal(off.qcStatus, 'offline');
  assert.equal(off.comandaPicoOficial, false);
  assert.equal(off.feelsLikeWuDisplay, 'sem dado');
  assert.equal(off.icMaxDisplay, 'sem dado');

  const stale = res.rows.find((r) => r.codigo === 'IRIODA17');
  assert.ok(stale);
  assert.equal(stale.isStale, true);
  assert.equal(stale.aprovada, false);
  assert.ok(stale.idadeLabel.includes('dado antigo'));

  // Também confirma que recomputeLiveHeatIndices preserva estação PWS offline na lista sem contaminar a mediana
  const live = recomputeLiveHeatIndices({
    baseHeat: null,
    acumulados: {
      estacoes: [
        {
          codigo: 'IRIODA6',
          nome: 'Escola Jacinto (Costazul)',
          categoria: 'pws',
          online: true,
          temp_atual: 32.0,
          umidade_atual: 73,
          vento_atual: 5.5,
          sensacao_atual: 41.5,
          sensacao_max_hoje: 46.6,
          ic_max_hoje: 46.4,
          hora_ic_max_hoje: '14:04',
          temp_max_hoje: 34.0,
          hora_temp_max_hoje: '14:24',
          ultima_leitura: '2026-12-22T16:26:43-03:00',
        },
        {
          codigo: 'IRIODA99',
          nome: 'Estação Offline',
          categoria: 'pws',
          online: false,
          temp_atual: null,
          umidade_atual: null,
          ultima_leitura: '2026-12-22T09:00:00-03:00',
        },
      ],
    },
    openMeteo: {
      current: { temperature_2m: 31.8, relative_humidity_2m: 72 },
    },
    nowMs: NOW_22_12_MS,
  });
  assert.equal(live.agora.estacoes_tempo_real.length, 2);
  const offLive = live.agora.estacoes_tempo_real.find((s) => s.codigo === 'IRIODA99');
  assert.ok(offLive);
  assert.equal(offLive.online, false);
  assert.equal(live.agora.maior_pico_hoje?.codigo, 'IRIODA6');
});

test('cenário com todas as estações aprovadas mantém contagem íntegra e pico oficial na maior aprovada', () => {
  const heat = makeReal22DecHeatDataset();
  heat.agora.estacoes_tempo_real = heat.agora.estacoes_tempo_real.slice(0, 2);
  heat.agora.pico_sinalizado_excluido = null;

  const res = buildHeatStationBreakdownRows(heat, NOW_22_12_MS);
  assert.equal(res.totalCount, 2);
  assert.equal(res.approvedCount, 2);
  assert.equal(res.flaggedCount, 0);
  assert.equal(res.offlineCount, 0);
  assert.equal(res.rows[0].codigo, 'IRIODA6');
  assert.equal(res.rows[0].comandaPicoOficial, true);
  assert.equal(res.rows[1].codigo, 'IRIODA17');
  assert.equal(res.rows[1].comandaPicoOficial, false);
});
