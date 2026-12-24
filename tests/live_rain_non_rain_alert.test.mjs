import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import fs from 'node:fs';
import { build } from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const tmpOut = path.join(os.tmpdir(), `liveRainConsensus_test_${process.pid}.mjs`);

await build({
  entryPoints: [path.resolve(__dirname, '../src/services/liveRainConsensus.ts')],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  outfile: tmpOut,
  logLevel: 'silent',
});

const {
  isRainOrStormAlert,
  classifyRainIntensityLabel,
  reconcileLiveRainConsensus,
} = await import(pathToFileURL(tmpOut).href);

test.after(() => {
  try {
    fs.unlinkSync(tmpOut);
  } catch {}
});

test('isRainOrStormAlert separa Onda de Calor de Tempestade e Chuvas Intensas', () => {
  assert.equal(
    isRainOrStormAlert({
      descricao: 'Onda de Calor',
      riscos: ['Temperatura 5ºC acima da média por período maior do que 05 dias.'],
    }),
    false
  );
  assert.equal(isRainOrStormAlert({ descricao: 'Baixa Umidade' }), false);
  assert.equal(isRainOrStormAlert({ descricao: 'Declínio de Temperatura' }), false);
  assert.equal(isRainOrStormAlert({ descricao: 'Ressaca' }), false);

  assert.equal(isRainOrStormAlert({ descricao: 'Tempestade' }), true);
  assert.equal(isRainOrStormAlert({ descricao: 'Chuvas Intensas' }), true);
  assert.equal(isRainOrStormAlert({ descricao: 'Acumulado de Chuva' }), true);
});

test('classifyRainIntensityLabel não rotula Onda de Calor Vermelha como Chuvas Intensas / Extrema', () => {
  assert.equal(
    classifyRainIntensityLabel(0.0, true, 'Vermelho', 'Onda de Calor', false, 0.0),
    'Sem chuva significativa'
  );
  assert.equal(
    classifyRainIntensityLabel(3.2, true, 'Vermelho', 'Onda de Calor', false, 5.0),
    'Chuva fraca'
  );
  assert.equal(
    classifyRainIntensityLabel(15.0, true, 'Vermelho', 'Tempestade', true, 60.0),
    'Tempestade Severa (Alerta)'
  );
});

test('reconcileLiveRainConsensus com Alerta Vermelho Onda de Calor #56826 não injeta 30mm nem 80%', () => {
  const ondaCalorAlert = {
    id: '56826',
    tipo: 'Onda de Calor',
    descricao: 'Onda de Calor',
    severidade: 'Grande Perigo',
    cor_nome: 'Vermelho',
    cor_badge: 'Alerta Vermelho • Grande Perigo',
    cor_hex: '#DC2626',
    eh_direto_ostras: true,
    inicio: '2026-12-23 12:25:00',
    fim: '2026-12-28 18:00:00',
    riscos: ['Risco à saúde. Temperatura 5ºC acima da média por período maior do que 05 dias.'],
    instrucoes: [],
  };

  const mockMeta = {
    analise_precipitacao_multifonte: {
      previsto_por_dia: [
        {
          data_iso: '2026-12-24',
          data_br: '24/12/2026',
          dia_semana: 'Quinta-feira',
          chuva_media_modelos_mm: 0.0,
          chuva_prob_pct: 10,
          fontes: {
            inmet_cosmo_meteograma_mm: 0.0,
            inmet_vime_cosmo28_mm: 0.0,
            inmet_vime_cosmo7_mm: 0.0,
            ecmwf_ifs_mm: 0.0,
            ecmwf_ifs_prob_pct: 10,
            gfs_mm: 0.0,
            gfs_prob_pct: 5,
            icon_mm: 0.0,
            icon_prob_pct: 10,
            inmet_resumo: 'Poucas nuvens',
          },
        },
      ],
    },
    dias_resumo: [
      {
        dia: 'QUINTA-FEIRA – 24/12/2026',
        data_iso: '2026-12-24',
        subtitulo: 'Sol com poucas nuvens',
        badge: 'NORMALIDADE',
        badge_tipo: 'info',
        pilares: {
          chuva: { label: 'CHUVA', val: '0.0 mm' },
          vento: { label: 'VENTO', val: 'Fraco • Rajadas 24 km/h' },
        },
        informe_populacao: [
          'Céu com poucas nuvens.',
          'Previsão de tempo seco e estável ao longo do dia, sem chuva significativa (consenso de 0.0 mm no dia; probabilidade de 10%).',
        ],
      },
    ],
  };

  const out = reconcileLiveRainConsensus({
    boletimMeta: mockMeta,
    boletimOficial: [],
    inmetAvisosFile: [ondaCalorAlert],
    acumulados: null,
  });

  const dia = out.boletimMeta.analise_precipitacao_multifonte.previsto_por_dia[0];
  const card = out.boletimMeta.dias_resumo[0];
  assert.equal(dia.chuva_media_modelos_mm, 0.0);
  assert.ok(dia.chuva_prob_pct <= 20, `Probabilidade esperada <= 20%, obtido ${dia.chuva_prob_pct}%`);
  assert.equal(dia.intensidade_chuva, 'Sem chuva significativa');
  assert.equal(dia.tem_alerta_inmet, true);
  assert.equal(dia.tem_alerta_chuva_inmet, false);
  assert.equal(dia.alerta_inmet_id, '56826');
  assert.equal(card.badge, 'ALERTA • ONDA DE CALOR');
  assert.equal(card.badge_tipo, 'danger');
  assert.ok(!String(card.pilares.chuva.val).includes('Teto 60'), 'Não pode mostrar Teto 60 mm para Onda de Calor');
});
