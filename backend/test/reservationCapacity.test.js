const test = require('node:test');
const assert = require('node:assert/strict');
const { validarCapacidadeReserva, salvarReservaComCapacidade, validadeCapacidadePix } = require('../dist/services/reservationCapacity');
const { reservaContaParaDisponibilidade } = require('../dist/services/reservaStatus');
const { createAffiliateFirestore } = require('./helpers/affiliateFirestore');

const DATE = '2099-08-10';
const NOW = new Date('2099-08-09T12:00:00Z');
const PACKS = [{ id: 'brunch', nome: 'Brunch', limite: 3, horarios: ['11:00', '13:00'] },
  { id: 'trilha', nome: 'Trilha', limite: 10, modoHorario: 'intervalo', horarioInicio: '09:00', horarioFim: '16:00' }];
const booking = (extra = {}) => ({ data: DATE, horario: '11:00', pacoteIds: ['brunch'], participantes: 2, status: 'aguardando', ...extra });
const check = (request, others = [], day = {}, now = NOW) => validarCapacidadeReserva(request, PACKS, [], day, others, { now });
const code = (value) => (error) => error.code === value;

test('últimas vagas incluem cobrança em andamento e liberam somente após a validade ou recusa', () => {
  const held = booking({ capacidadeReservadaAte: new Date('2099-08-09T15:00:00Z') });
  assert.throws(() => check(booking(), [held]), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.doesNotThrow(() => check(booking(), [{ ...held, status: 'recusado' }]));
  assert.doesNotThrow(() => check(booking(), [{ ...held, capacidadeReservadaAte: new Date('2099-08-09T11:59:00Z') }]));
  assert.equal(reservaContaParaDisponibilidade({ ...held, naoConsomeDisponibilidade: true }, NOW.getTime()), false);
  assert.equal(reservaContaParaDisponibilidade({ ...held, status: 'cancelado' }, NOW.getTime()), false);
  assert.throws(() => check(booking(), [{ ...held, participantes: 1, pixCorrecaoPendente: true, capacidadeParticipantesEmCorrecao: 2 }]), code('BOOKING_CAPACITY_EXCEEDED'));
});

test('combo usa horário próprio de cada atividade e não passa por horário já encerrado', () => {
  const request = booking({ pacoteIds: ['brunch', 'trilha'], horario: null, horariosPorPacote: { brunch: '11:00', trilha: '09:00' } });
  assert.throws(() => check(request, [], {}, new Date(`${DATE}T15:00:00Z`)), code('BOOKING_TIME_UNAVAILABLE'));
  assert.doesNotThrow(() => check(booking({ pacoteIds: ['trilha'], horario: null }), [], {}, new Date(`${DATE}T17:00:00Z`)));
  assert.throws(() => check(booking({ pacoteIds: ['trilha'], horario: null }), [], {}, new Date(`${DATE}T18:00:00Z`)), code('BOOKING_TIME_UNAVAILABLE'));
});

test('fechamento do horário vale para pacote avulso e combo, sem afetar os demais horários', () => {
  const day = { horarios: { [`${DATE}-brunch-11:00`]: false } };
  assert.throws(() => check(booking(), [], day), code('BOOKING_SLOT_CLOSED'));
  assert.throws(() => check(booking({ pacoteIds: ['brunch', 'trilha'] }), [], day), code('BOOKING_SLOT_CLOSED'));
  assert.doesNotThrow(() => check(booking({ horario: '13:00' }), [], day));
});

test('conta categorias gratuitas, participantes por grupo e registros legados no mesmo lugar', () => {
  const legacy = { Data: DATE, Status: 'pago', Horario: '11:00', Atividade: 'Brunch', adultos: 1, naoPagante: 1 };
  assert.throws(() => check(booking(), [legacy]), code('BOOKING_CAPACITY_EXCEEDED'));
  const request = booking({ pacoteIds: ['brunch', 'trilha'], participantes: 10, gruposParticipacao: [
    { pacoteIds: ['brunch'], participantesPorTipo: { adulto: 1, gratuito: 1 } },
    { pacoteIds: ['trilha'], participantes: 8 },
  ] });
  assert.doesNotThrow(() => check(request));
  assert.throws(() => check(request, [booking({ status: 'pago', participantes: 2 })]), code('BOOKING_CAPACITY_EXCEEDED'));
});

test('vagas extras continuam específicas de data, pacote e horário; capacidade desconhecida falha fechada', () => {
  const paid = booking({ status: 'pago' });
  assert.doesNotThrow(() => check(booking(), [paid], { vagasExtras: { [`${DATE}-brunch-11:00`]: 1 } }));
  assert.throws(() => check(booking(), [paid], { vagasExtras: { [`${DATE}-brunch-13:00`]: 10 } }), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.throws(() => check(booking({ pacoteIds: ['desconhecido'] })), code('BOOKING_PACKAGE_INVALID'));
});

test('duas tentativas simultâneas não conseguem tomar os mesmos últimos lugares', async () => {
  const fixture = createAffiliateFirestore(Object.fromEntries(PACKS.map(({ id, ...pack }) => ['pacotes/' + id, pack])));
  // Firestore serializes conflicting transactions; this fixture executes each
  // transaction against committed state and preserves that contract.
  const originalTransaction = fixture.db.runTransaction;
  let queue = Promise.resolve();
  fixture.db.runTransaction = (callback) => {
    const result = queue.then(() => originalTransaction(callback));
    queue = result.catch(() => undefined);
    return result;
  };
  const result = await Promise.allSettled(['first', 'second'].map((id) => salvarReservaComCapacidade(id, booking(), { db: fixture.db, now: NOW })));
  assert.equal(result.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(result.find((item) => item.status === 'rejected').reason.code, 'BOOKING_CAPACITY_EXCEEDED');
  assert.equal([...fixture.records.keys()].filter((path) => path.startsWith('reservas/')).length, 1);
  assert.equal(fixture.records.get('disponibilidade/' + DATE).checkoutCapacityRevision, 1);
});

test('retry não conta sua própria pré-reserva nem substitui os dados do cliente', async () => {
  const fixture = createAffiliateFirestore({ 'pacotes/brunch': PACKS[0], 'reservas/existing': booking({ nome: 'Original', capacidadeReservadaAte: new Date(`${DATE}T23:59:59-03:00`) }) });
  await salvarReservaComCapacidade('existing', booking({ nome: 'Outra pessoa' }), { db: fixture.db, now: NOW });
  assert.equal(fixture.records.get('reservas/existing').nome, 'Original');
});

test('transação conta Data legada, converte Timestamp Web e não grava vaga se estiver fechado', async () => {
  const fixture = createAffiliateFirestore({ 'pacotes/brunch': PACKS[0], 'reservas/legacy': { Data: DATE, status: 'pago', atividade: 'Brunch', horario: '11:00', participantes: 2 } });
  await assert.rejects(salvarReservaComCapacidade('new', booking(), { db: fixture.db, now: NOW }), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.equal(fixture.records.has('reservas/new'), false);
  fixture.records.delete('reservas/legacy');
  class WebTimestamp { toDate() { return NOW; } }
  await salvarReservaComCapacidade('new', booking({ criadoEm: new WebTimestamp(), semValor: undefined }), { db: fixture.db, now: NOW });
  assert.equal(fixture.records.get('reservas/new').criadoEm.getTime(), NOW.getTime());
  assert.equal('semValor' in fixture.records.get('reservas/new'), false);
});

test('Timestamp reservations use the same last seats as string reservations', async () => {
  const fixture = createAffiliateFirestore({ 'pacotes/brunch': PACKS[0],
    'reservas/timestamp': booking({ data: new Date(`${DATE}T12:00:00-03:00`), status: 'pago', participantes: 2 }),
  });
  await assert.rejects(salvarReservaComCapacidade('new', booking(), { db: fixture.db, now: NOW }), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.equal(fixture.records.has('reservas/new'), false);
});

test('validade do Pix sem fuso usa Brasília e não libera uma cobrança de validade desconhecida', () => {
  assert.equal(validadeCapacidadePix('2099-08-09 14:00:00', DATE).toISOString(), '2099-08-09T17:00:00.000Z');
  assert.equal(validadeCapacidadePix(undefined, DATE, NOW).toISOString(), '2099-08-11T02:59:59.999Z');
  assert.equal(validadeCapacidadePix(undefined, '2099-12-01', NOW).toISOString(), '2099-08-11T02:59:59.999Z');
  assert.equal(validadeCapacidadePix('2099-08-09', DATE, NOW).toISOString(), '2099-08-10T02:59:59.999Z');
});


test('horários divergentes ocupam os dois horários até o reparo e não podem entrar no checkout', () => {
  const legacy = booking({ status: 'pago', horariosPorPacote: { brunch: '13:00' } });
  assert.throws(() => check(booking(), [legacy]), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.throws(() => check(booking({ horario: '13:00' }), [legacy]), code('BOOKING_CAPACITY_EXCEEDED'));
  assert.throws(() => check(booking({ horariosPorPacote: { brunch: '13:00' } })), code('BOOKING_SCHEDULE_INCONSISTENT'));
  const multiple = [{ ...PACKS[0] }, { id: 'outro', nome: 'Outro', limite: 3, horarios: ['11:00', '13:00'] }];
  assert.doesNotThrow(() => validarCapacidadeReserva(booking({ pacoteIds: ['brunch', 'outro'], horariosPorPacote: { brunch: '11:00', outro: '13:00' } }), multiple, [], {}, [], { now: NOW }));
});
