const test = require('node:test');
const assert = require('node:assert/strict');
const { salvarReservaAdmin } = require('../dist/services/adminReservationWrite');
const { salvarReservaComCapacidade } = require('../dist/services/reservationCapacity');
const { affiliateTraceabilityFixture } = require('./helpers/affiliateTraceabilityFixture');
const NOW = new Date('2027-01-01T12:00:00Z');
const DATE = '2027-01-02';
const booking = (extra = {}) => ({ nome: 'Visitante sintético', cpf: '', telefone: '', data: DATE, horario: '11:00',
  pacoteIds: ['brunch'], participantes: 2, adultos: 2, participantesPorTipo: { adulto: 2 }, valor: 280, status: 'pago', confirmada: true, ...extra });
const setup = (seed = {}, limit = 3) => {
  const f = affiliateTraceabilityFixture({ 'pacotes/brunch': { nome: 'Brunch', limite: limit, horarios: ['09:00', '11:00', '13:00'], ativo: true }, ...seed });
  return { ...f, deps: { db: f.db, now: NOW } };
};
const save = (f, id, value, options = {}) => salvarReservaAdmin(id, value, 'authorized-admin', options, f.deps);

test('manual create enforces the real limit even when a caller requests an exception', async () => {
  const f = setup({ 'reservas/paid': booking({ naoConsomeDisponibilidade: true }) });
  await assert.rejects(save(f, 'new', booking({ naoConsomeDisponibilidade: true }), { criar: true }), { code: 'BOOKING_CAPACITY_EXCEEDED' });
  assert.equal(f.value('reservas/new'), undefined);
  assert.equal([...f.rows.keys()].filter((path) => path.startsWith('reservas_auditoria_capacidade/')).length, 0);
});

test('simultaneous manual requests use the same last seats as the checkout', async () => {
  const f = setup();
  const result = await Promise.allSettled([
    save(f, 'manual', booking(), { criar: true }),
    salvarReservaComCapacidade('checkout', booking({ status: 'aguardando', confirmada: false }), f.deps),
  ]);
  assert.equal(result.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(result.find((item) => item.status === 'rejected').reason.code, 'BOOKING_CAPACITY_EXCEEDED');
  assert.equal([...f.rows.keys()].filter((path) => path.startsWith('reservas/')).length, 1);
});

test('repeated manual save creates only one record and one audit event', async () => {
  const f = setup();
  const result = await Promise.all([save(f, 'same', booking(), { criar: true }), save(f, 'same', booking(), { criar: true })]);
  assert.equal(result.filter((item) => item.replayed).length, 1);
  assert.equal(f.value('reservas/same').participantes, 2);
  assert.equal(f.value('reservas/same').bookingRevision, 1);
  assert.equal([...f.rows.keys()].filter((path) => path.startsWith('reservas_auditoria_capacidade/')).length, 1);
  await assert.rejects(save(f, 'same', booking({ valor: 10 }), { criar: true }), { code: 'BOOKING_ALREADY_EXISTS' });
});

test('manual edits cannot increase visitors beyond capacity and stale forms cannot overwrite a newer revision', async () => {
  const f = setup({ 'reservas/original': booking() });
  await assert.rejects(save(f, 'original', booking({ participantes: 4, adultos: 4, participantesPorTipo: { adulto: 4 } }), { expectedRevision: 0 }), { code: 'BOOKING_CAPACITY_EXCEEDED' });
  assert.equal(f.value('reservas/original').participantes, 2);
  await save(f, 'original', { observacao: 'Atualização sintética' }, { expectedRevision: 0 });
  await assert.rejects(save(f, 'original', { observacao: 'Antiga' }, { expectedRevision: 0 }), { code: 'BOOKING_CHANGED' });
  assert.equal(f.value('reservas/original').observacao, 'Atualização sintética');
});

test('old excess may be reduced or have its contact corrected without adding another occupied seat', async () => {
  const f = setup({ 'reservas/over': booking({ participantes: 6, adultos: 6, participantesPorTipo: { adulto: 6 } }),
    ['disponibilidade/' + DATE]: { horarios: { [DATE + '-brunch-11:00']: false } } });
  await save(f, 'over', { observacao: 'Sem alterar participantes' }, { expectedRevision: 0 });
  await save(f, 'over', { participantes: 5, adultos: 5, participantesPorTipo: { adulto: 5 } }, { expectedRevision: 1 });
  assert.equal(f.value('reservas/over').participantes, 5);
  await assert.rejects(save(f, 'over', { participantes: 6, adultos: 6, participantesPorTipo: { adulto: 6 } }, { expectedRevision: 2 }), { code: 'BOOKING_SLOT_CLOSED' });
});

test('reschedule sees Timestamp visitors and preserves payment, identities and value on rejection and success', async () => {
  const original = booking({ data: '2027-01-03', asaasPaymentId: 'pay_preserved', formaPagamento: 'PIX', valor: 520,
    commercialAttribution: { agencyId: 'preserved-agency' } });
  const f = setup({ 'reservas/original': original, 'reservas/timestamp': booking({ data: new Date(DATE + 'T12:00:00-03:00'), participantes: 3, adultos: 3, participantesPorTipo: { adulto: 3 } }) });
  await assert.rejects(save(f, 'original', { data: DATE, horario: '11:00' }, { somenteAgenda: true, expectedRevision: 0 }), { code: 'BOOKING_CAPACITY_EXCEEDED' });
  assert.equal(f.value('reservas/original').data, '2027-01-03');
  await save(f, 'original', { data: DATE, horario: '13:00', valor: 0, asaasPaymentId: 'attacker' }, { somenteAgenda: true, expectedRevision: 0 });
  const saved = f.value('reservas/original');
  assert.equal(saved.data, DATE); assert.equal(saved.horario, '13:00'); assert.equal(saved.horariosPorPacote.brunch, '13:00');
  for (const field of ['nome', 'cpf', 'valor', 'formaPagamento', 'status', 'asaasPaymentId', 'commercialAttribution']) assert.deepEqual(saved[field], original[field]);
});

test('editing repairs only schedule mirrors, including a legacy Timestamp date, without moving the visible visit', async () => {
  const f = setup({ 'reservas/legacy': booking({ data: new Date(DATE + 'T12:00:00-03:00'), horario: '11:00', horariosPorPacote: { brunch: '13:00' }, asaasPaymentId: 'pay_legacy' }) });
  await save(f, 'legacy', { data: DATE, horario: '11:00' }, { somenteAgenda: true, expectedRevision: 0 });
  const saved = f.value('reservas/legacy');
  assert.equal(saved.data, DATE); assert.equal(saved.horario, '11:00'); assert.equal(saved.horariosPorPacote.brunch, '11:00');
  assert.equal(saved.asaasPaymentId, 'pay_legacy');
});

test('staff can register a visit already underway today while the public checkout still rejects passed times', async () => {
  const f = setup(); f.deps.now = new Date('2027-01-01T15:00:00Z');
  const today = booking({ data: '2027-01-01' });
  await save(f, 'staff', today, { criar: true });
  await assert.rejects(salvarReservaComCapacidade('public', { ...today, status: 'aguardando', confirmada: false }, f.deps), { code: 'BOOKING_TIME_UNAVAILABLE' });
});
