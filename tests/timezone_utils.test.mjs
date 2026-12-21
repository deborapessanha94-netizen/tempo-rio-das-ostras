import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeDataAgeMinutes,
  formatBrtDateTime,
  formatUtcAndBrtRound,
  getBrtDateParts,
  parseTimestampBrtOrUtcMs,
} from '../src/services/timezoneUtils.ts';

test('Virada de dia: 21:30 BRT (21/12) == 00:30 UTC (22/12) não vira o dia em BRT', () => {
  const ms = Date.parse('2026-12-22T00:30:00Z');
  const p = getBrtDateParts(ms);
  assert.equal(p.dateIso, '2026-12-21');
  assert.equal(p.hhmm, '21:30');
  assert.equal(formatBrtDateTime(ms), '21/12/2026 21:30 BRT');
  assert.equal(formatUtcAndBrtRound(ms), '22/12 00:30 UTC (21/12 21:30 BRT)');
});

test('Meia-noite exata em BRT (00:00 BRT = 03:00 UTC) vira o dia corretamente', () => {
  const ms = Date.parse('2026-12-22T03:00:00Z');
  const p = getBrtDateParts(ms);
  assert.equal(p.dateIso, '2026-12-22');
  assert.equal(p.hhmm, '00:00');
  assert.equal(formatBrtDateTime(ms), '22/12/2026 00:00 BRT');
  assert.equal(formatUtcAndBrtRound(ms), '22/12 03:00 UTC (00:00 BRT)');
});

test('Carta sinótica / rodada 00 UTC e 12 UTC exibem UTC e BRT sem ambiguidade', () => {
  assert.equal(formatUtcAndBrtRound('2026-12-21T00:00:00Z'), '21/12 00:00 UTC (20/12 21:00 BRT)');
  assert.equal(formatUtcAndBrtRound('2026-12-21T12:00:00Z'), '21/12 12:00 UTC (09:00 BRT)');
});

test('Parser unificado trata ISO Z, ISO -03:00, ISO sem offset e DD/MM/YYYY de forma idêntica', () => {
  const expected = Date.parse('2026-12-21T18:30:00Z');
  const variants = [
    '2026-12-21T18:30:00Z',
    '2026-12-21T15:30:00-03:00',
    '2026-12-21 15:30:00',
    '2026-12-21T15:30:00',
    '21/12/2026 15:30',
    '21/12/2026 15:30:00',
    '21/12/2026 às 15:30 BRT',
    '21/12/2026 18:30 UTC',
  ];
  for (const v of variants) {
    assert.equal(parseTimestampBrtOrUtcMs(v), expected, `Divergência ao interpretar "${v}"`);
  }
});

test('Data isolada YYYY-MM-DD é meia-noite BRT (03:00Z), nunca dia anterior às 21h BRT', () => {
  const ms = parseTimestampBrtOrUtcMs('2026-12-21');
  assert.equal(ms, Date.parse('2026-12-21T03:00:00Z'));
  assert.equal(getBrtDateParts(ms).dateIso, '2026-12-21');
});

test('Cálculo de idade de dado consistente entre carimbo UTC, BRT com offset e BRT legado', () => {
  const nowMs = Date.parse('2026-12-21T19:15:00Z'); // 16:15 BRT
  assert.equal(computeDataAgeMinutes('2026-12-21T18:30:00Z', nowMs), 45);
  assert.equal(computeDataAgeMinutes('2026-12-21T15:30:00-03:00', nowMs), 45);
  assert.equal(computeDataAgeMinutes('2026-12-21 15:30:00', nowMs), 45);
  assert.equal(computeDataAgeMinutes('21/12/2026 15:30', nowMs), 45);
  assert.equal(computeDataAgeMinutes('2026-12-19T03:40:00Z', Date.parse('2026-12-21T19:40:00Z')), 3840);
});

test('Entradas vazias ou inválidas retornam 0 / null / "--" sem exceção', () => {
  assert.equal(parseTimestampBrtOrUtcMs(null), 0);
  assert.equal(parseTimestampBrtOrUtcMs(''), 0);
  assert.equal(parseTimestampBrtOrUtcMs('invalido'), 0);
  assert.equal(computeDataAgeMinutes('', Date.now()), null);
  assert.equal(formatBrtDateTime(''), '--');
});
