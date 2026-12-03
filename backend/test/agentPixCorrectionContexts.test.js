const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { Timestamp } = require('firebase-admin/firestore');
const sourceMode = process.env.VAGAFOGO_TEST_SOURCE === '1';
if (sourceMode) require('ts-node').register({ project: path.join(__dirname, '../tsconfig.json'), transpileOnly: true });
const folder = sourceMode ? 'src' : 'dist';
const admin = require(`../${folder}/services/firebaseAdmin`);
const agent = require(`../${folder}/services/agentReservationTools`);
const correction = require(`../${folder}/services/agentPixCorrection`);
const { affiliateTraceabilityFixture } = require('./helpers/affiliateTraceabilityFixture');
const PHONE = '5561999990000';
const RESERVATION = '2bda47aa-65bf-4b24-8974-6152a3974321';
const PAYMENT = 'pay_synthetic_correctable';
const TOKEN = 'Z'.repeat(43);
const hash = (value) => require('node:crypto').createHash('sha256').update(`agente-checkout:v1\0${value}`).digest('hex');
const HANDOFF = `crm_agente_checkout_handoffs/${hash(TOKEN)}`;
const expiry = () => Timestamp.fromMillis(Date.now() + 3600000);
const reservation = () => ({ telefone: PHONE, status: 'aguardando', confirmada: false, formaPagamento: 'PIX',
  asaasPaymentId: PAYMENT, data: '2099-08-10', horario: '10:00', valor: 200, pacoteIds: ['brunch'],
  atividade: 'Brunch', participantes: 2, participantesPorTipo: { adulto: 2 }, idadesPorTipo: {} });
const draft = (extra = {}) => ({ sessionId: 'whatsapp_' + PHONE, telefone: PHONE, tipoOferta: 'pacote', ofertaId: 'brunch',
  data: '2099-08-10', horario: '10:00', participantesPorTipo: { adulto: 2 }, idadesPorTipo: {},
  nome: 'Synthetic Customer', email: 'synthetic@example.test', cpf: '52998224725', formaPagamento: 'PIX',
  confirmouResumo: true, reservaId: RESERVATION, pagamentoId: PAYMENT,
  pixCopiaCola: 'OLD_PIX', pixLinkVagafogo: 'https://vagafogo.com.br/reservar?agent_checkout=' + TOKEN, ...extra });
const corrected = () => ({ valor: 140, participantes: 2, participantesPorTipo: { adulto: 1, crianca: 1 }, idadesPorTipo: { crianca: [7] },
  gruposParticipacao: [{ tipo: 'pacote', refId: 'brunch', pacoteIds: ['brunch'], participantesPorTipo: { adulto: 1, crianca: 1 }, idadesPorTipo: { crianca: [7] } }],
  horariosPorPacote: { brunch: '10:00' }, horario: '10:00', data: '2099-08-10',
  oferta: { tipo: 'pacote', id: 'brunch', nome: 'Brunch corrigido', pacoteIds: ['brunch'] }, confirmouResumo: true });
const charge = () => ({ id: PAYMENT, billingType: 'PIX', status: 'PENDING', pixKey: 'FRESH_PIX_140', qrCodeImage: 'data:image/png;base64,RlJFU0g=', expirationDate: '2099-08-10' });

function setup(t, seed = {}) {
  const fixture = affiliateTraceabilityFixture({ [`reservas/${RESERVATION}`]: reservation(), ...seed });
  t.mock.method(admin, 'obterFirestoreAdmin', () => fixture.db);
  t.mock.method(globalThis, 'fetch', async () => { throw Error('External provider access is forbidden in Pix synchronization tests'); });
  return fixture;
}

test('pending Pix composition changes preserve IDs, require a new summary and stop old QR handoffs', async (t) => {
  const fixture = setup(t, {
    [HANDOFF]: { reservaId: RESERVATION, paymentId: PAYMENT, expiraEm: expiry(), payload: { tipo: 'pix_existente', formaPagamento: 'PIX', reservaId: RESERVATION, paymentId: PAYMENT, pixKey: 'OLD_PIX' } },
  });
  await agent.salvarRascunhoReservaAgente(draft());
  const changed = await agent.salvarRascunhoReservaAgente(draft({
    participantesPorTipo: { adulto: 1, crianca: 1 }, idadesPorTipo: { crianca: [7] },
    confirmouResumo: true, reservaId: 'must-not-replace', pagamentoId: 'must-not-replace',
  }));
  assert.equal(changed.dados.reservaId, RESERVATION);
  assert.equal(changed.dados.pagamentoId, PAYMENT);
  assert.equal(changed.dados.confirmouResumo, false);
  assert.equal(changed.dados.pixCorrecaoPendente, true);
  assert.equal(changed.dados.pixCopiaCola, undefined);
  assert.equal(changed.dados.pixLinkVagafogo, undefined);
  assert.equal(changed.dados.nome, 'Synthetic Customer');
  const replayedCache = await agent.salvarRascunhoReservaAgente({ sessionId: 'whatsapp_' + PHONE, telefone: PHONE,
    reservaId: 'must-not-replace', pagamentoId: 'must-not-replace', pixCopiaCola: 'OLD_PIX', pixLinkVagafogo: 'https://synthetic.invalid/old', pixCorrecaoPendente: false });
  assert.equal(replayedCache.dados.reservaId, RESERVATION);
  assert.equal(replayedCache.dados.pagamentoId, PAYMENT);
  assert.equal(replayedCache.dados.pixCorrecaoPendente, true);
  assert.equal(replayedCache.dados.pixCopiaCola, undefined);
  assert.equal(replayedCache.dados.pixLinkVagafogo, undefined);
  assert.equal(fixture.value(`reservas/${RESERVATION}`).valor, 200, 'Draft editing does not mutate the live payment or reservation');
  await assert.rejects(agent.criarLinkPixExistenteAgente({ reservaId: RESERVATION, paymentId: PAYMENT, telefone: PHONE }), /AGENT_PIX_CORRECTION_PENDING/);
  await assert.rejects(agent.obterCheckoutAgente(TOKEN), /AGENT_PIX_CORRECTION_PENDING/);
});

test('paid reservations retain their association without becoming a pending Pix correction', async (t) => {
  setup(t, { [`reservas/${RESERVATION}`]: { ...reservation(), status: 'pago', confirmada: true } });
  await agent.salvarRascunhoReservaAgente(draft());
  const changed = await agent.salvarRascunhoReservaAgente({ sessionId: 'whatsapp_' + PHONE, telefone: PHONE,
    participantesPorTipo: { adulto: 1, crianca: 1 }, idadesPorTipo: { crianca: [7] } });
  assert.equal(changed.dados.reservaId, RESERVATION);
  assert.equal(changed.dados.pagamentoId, PAYMENT);
  assert.equal(changed.dados.pixCorrecaoPendente, undefined);
});

test('synchronization refreshes every associated response, Pix handoff and draft without replacing customer context', async (t) => {
  const draftId = agent.reservationDraftIdentity(draft()).id;
  const draftPath = 'crm_agente_reserva_rascunhos/' + draftId;
  const oldData = draft({ pixCorrecaoPendente: true, affiliateContextToken: 'A'.repeat(43) });
  const original = { [`reservas/${RESERVATION}`]: { ...reservation(), ...corrected(), valor: 140 },
    '_payment_idempotency/attempt-a': { reservaId: RESERVATION, paymentId: PAYMENT, requestHash: 'unchanged-a', status: 'completed', responseBody: { status: 'ok', reservaId: RESERVATION, cobranca: { id: PAYMENT, pixKey: 'OLD_PIX', qrCodeImage: 'OLD_IMAGE' }, extra: 'preserve-response' } },
    '_payment_idempotency/attempt-b': { reservaId: RESERVATION, paymentId: PAYMENT, requestHash: 'unchanged-b', status: 'completed', responseBody: { reservaId: RESERVATION, cobranca: { id: PAYMENT, pixKey: 'OLD_PIX' } } },
    '_payment_idempotency/foreign': { reservaId: 'another', paymentId: 'pay_foreign', responseBody: { unchanged: true } },
    [HANDOFF]: { reservaId: RESERVATION, paymentId: PAYMENT, expiraEm: expiry(), telefone: PHONE, sessionId: 'site_synthetic123456',
      payload: { tipo: 'pix_existente', formaPagamento: 'PIX', reservaId: RESERVATION, paymentId: PAYMENT, nome: 'Original customer', cpf: 'PRIVATE_CPF',
        affiliateContextToken: 'trusted-existing', valorValidado: 200, participantesPorTipo: { adulto: 2 }, idadesPorTipo: { old: [5] }, pixKey: 'OLD_PIX' } },
    [draftPath]: { sessionId: 'whatsapp_' + PHONE, telefone: PHONE, teste: false, dados: oldData, expiraEm: expiry() },
    'crm_agente_reserva_rascunhos/other': { dados: { reservaId: 'another', pixCorrecaoPendente: true } },
  };
  const fixture = setup(t, original);
  const result = await agent.sincronizarPixReservaCorrigida(RESERVATION, PAYMENT, charge(), corrected());
  assert.deepEqual(result, { tentativasAtualizadas: 2, checkoutsAtualizados: 1, rascunhosAtualizados: 1 });
  for (const key of ['attempt-a', 'attempt-b']) {
    const attempt = fixture.value('_payment_idempotency/' + key);
    assert.equal(attempt.requestHash, key === 'attempt-a' ? 'unchanged-a' : 'unchanged-b');
    assert.equal(attempt.status, 'completed');
    assert.equal(attempt.responseBody.cobranca.pixKey, 'FRESH_PIX_140');
    assert.equal(attempt.responseBody.cobranca.value, 140);
    assert.deepEqual(attempt.responseBody.participantesPorTipo, { adulto: 1, crianca: 1 });
  }
  const handoff = await agent.obterCheckoutAgente(TOKEN);
  assert.equal(handoff.valorValidado, 140);
  assert.equal(handoff.pixKey, 'FRESH_PIX_140');
  assert.deepEqual(handoff.participantesPorTipo, { adulto: 1, crianca: 1 });
  assert.deepEqual(handoff.idadesPorTipo, { crianca: [7] }, 'Replacing a map cannot retain removed old participant ages');
  assert.equal(handoff.nome, 'Original customer');
  assert.equal(handoff.cpf, 'PRIVATE_CPF');
  assert.equal(handoff.affiliateContextToken, 'trusted-existing');
  assert.equal(handoff.sessionId, undefined);
  const saved = fixture.value(draftPath);
  assert.equal(saved.sessionId, original[draftPath].sessionId);
  assert.equal(saved.telefone, PHONE);
  assert.equal(saved.dados.nome, oldData.nome);
  assert.equal(saved.dados.email, oldData.email);
  assert.equal(saved.dados.cpf, oldData.cpf);
  assert.equal(saved.dados.affiliateContextToken, oldData.affiliateContextToken);
  assert.equal(saved.dados.confirmouResumo, true);
  assert.equal(saved.dados.pixCorrecaoPendente, false);
  assert.equal(saved.dados.reservaId, RESERVATION);
  assert.equal(saved.dados.pagamentoId, PAYMENT);
  assert.equal(saved.dados.pixCopiaCola, 'FRESH_PIX_140');
  assert.deepEqual(saved.dados.idadesPorTipo, { crianca: [7] });
  assert.deepEqual(fixture.value('_payment_idempotency/foreign'), original['_payment_idempotency/foreign']);
  assert.deepEqual(fixture.value('crm_agente_reserva_rascunhos/other'), original['crm_agente_reserva_rascunhos/other']);
  assert.deepEqual(await agent.sincronizarPixReservaCorrigida(RESERVATION, PAYMENT, charge(), corrected()), result, 'The same synchronization is safe to replay');
});

test('pending correction on the reservation blocks cached QR even without any associated draft', async (t) => {
  const fixture = setup(t, { [`reservas/${RESERVATION}`]: { ...reservation(), pixCorrecaoPendente: true },
    [HANDOFF]: { reservaId: RESERVATION, paymentId: PAYMENT, expiraEm: expiry(), payload: { tipo: 'pix_existente', pixKey: 'OLD_PIX' } } });
  await assert.rejects(agent.criarLinkPixExistenteAgente({ reservaId: RESERVATION, paymentId: PAYMENT, telefone: PHONE }), /AGENT_PIX_CORRECTION_PENDING/);
  await assert.rejects(agent.obterCheckoutAgente(TOKEN), /AGENT_PIX_CORRECTION_PENDING/);
  for (const pixCorrectionState of ['processing', 'reconciling', 'awaiting_sync']) {
    fixture.rows.set(`reservas/${RESERVATION}`, { ...reservation(), pixCorrectionState });
    await assert.rejects(agent.criarLinkPixExistenteAgente({ reservaId: RESERVATION, paymentId: PAYMENT, telefone: PHONE }), /AGENT_PIX_CORRECTION_PENDING/);
    await assert.rejects(agent.obterCheckoutAgente(TOKEN), /AGENT_PIX_CORRECTION_PENDING/);
  }
});

test('synchronization rejects a payment mismatch and removes stale QR when a fresh QR is unavailable', async (t) => {
  const fixture = setup(t, {
    '_payment_idempotency/attempt': { reservaId: RESERVATION, paymentId: PAYMENT, responseBody: { cobranca: { pixKey: 'OLD_PIX', qrCodeImage: 'OLD_IMAGE', expirationDate: 'OLD_DATE' } } },
    [HANDOFF]: { reservaId: RESERVATION, paymentId: PAYMENT, payload: { formaPagamento: 'PIX', pixKey: 'OLD_PIX', qrCodeImage: 'OLD_IMAGE', pixExpirationDate: 'OLD_DATE' } },
    'crm_agente_reserva_rascunhos/draft': { dados: draft({ pixCorrecaoPendente: true }) },
  });
  await assert.rejects(agent.sincronizarPixReservaCorrigida(RESERVATION, 'pay_wrong', { ...charge(), id: 'pay_wrong' }, corrected()), /PAYMENT_MISMATCH/);
  assert.equal(fixture.value('_payment_idempotency/attempt').responseBody.cobranca.pixKey, 'OLD_PIX');
  await agent.sincronizarPixReservaCorrigida(RESERVATION, PAYMENT, { id: PAYMENT, billingType: 'PIX', status: 'PENDING' }, corrected());
  assert.equal(fixture.value('_payment_idempotency/attempt').responseBody.cobranca.pixKey, null);
  assert.equal(fixture.value('_payment_idempotency/attempt').responseBody.cobranca.qrCodeImage, null);
  assert.equal(fixture.value(HANDOFF).payload.pixKey, null);
  assert.equal(fixture.value(HANDOFF).payload.pixExpirationDate, null);
  assert.equal(fixture.value('crm_agente_reserva_rascunhos/draft').dados.pixCopiaCola, undefined);
});

test('the real correction service synchronizes its returned snapshot before exposing the refreshed Pix checkout', async (t) => {
  const fixture = setup(t, {
    '_payment_idempotency/attempt': { reservaId: RESERVATION, paymentId: PAYMENT, responseBody: { cobranca: { id: PAYMENT, pixKey: 'OLD_PIX' } } },
    [HANDOFF]: { reservaId: RESERVATION, paymentId: PAYMENT, expiraEm: expiry(), payload: { tipo: 'pix_existente', formaPagamento: 'PIX', pixKey: 'OLD_PIX' } },
    'crm_agente_reserva_rascunhos/draft': { dados: draft({ pixCorrecaoPendente: true }) },
  });
  const expected = corrected();
  const provider = { id: PAYMENT, externalReference: RESERVATION, billingType: 'PIX', status: 'PENDING', value: 200, dueDate: '2099-08-10' };
  const requests = [];
  const dependencies = { db: fixture.db,
    simularReserva: async () => ({ ...expected, disponivel: true, prontoParaPagamento: true,
      categoriasLegadas: { adultos: 1, criancas: 1, bariatrica: 0, naoPagantes: 0 } }),
    fetch: async (url, options) => {
      requests.push({ method: options.method, path: new URL(url).pathname });
      if (options.method === 'PUT') provider.value = JSON.parse(options.body).value;
      const data = String(url).endsWith('/pixQrCode')
        ? { payload: charge().pixKey, encodedImage: 'RlJFU0g=', expirationDate: '2099-08-10' } : { ...provider };
      return { ok: true, json: async () => data };
    },
  };
  const result = await correction.corrigirPixReservaAgente({ reservaId: RESERVATION, telefone: PHONE,
    participantesPorTipo: expected.participantesPorTipo, idadesPorTipo: expected.idadesPorTipo, confirmouResumo: true }, dependencies);
  assert.equal(result.status, 'updated');
  assert.equal(result.cobranca.id, PAYMENT);
  assert.equal(fixture.value(`reservas/${RESERVATION}`).pixCorrectionState, 'awaiting_sync');
  await assert.rejects(agent.obterCheckoutAgente(TOKEN), /AGENT_PIX_CORRECTION_PENDING/);
  await agent.sincronizarPixReservaCorrigida(result.reservaId, result.cobranca.id, result.cobranca, result.snapshot);
  await correction.concluirSincronizacaoPixCorrigido(result.reservaId, result.operationId, dependencies);
  const checkout = await agent.obterCheckoutAgente(TOKEN);
  assert.equal(checkout.valorValidado, 140);
  assert.equal(checkout.pixKey, 'FRESH_PIX_140');
  assert.deepEqual(checkout.participantesPorTipo, expected.participantesPorTipo);
  assert.deepEqual(checkout.idadesPorTipo, expected.idadesPorTipo);
  assert.equal(fixture.value('crm_agente_reserva_rascunhos/draft').dados.confirmouResumo, true);
  assert.equal(fixture.value(`reservas/${RESERVATION}`).pixCorrecaoPendente, false);
  assert.equal(requests.filter((request) => request.method === 'PUT').length, 1);
  assert.ok(requests.every((request) => request.path.startsWith('/v3/payments/' + PAYMENT)), 'Only the existing payment may be accessed');
});
