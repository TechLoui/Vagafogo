const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
require('ts-node').register({ project: path.join(__dirname, '../tsconfig.json'), transpileOnly: true, preferTsExts: true });
const { corrigirPixReservaAgente, concluirSincronizacaoPixCorrigido } = require('../src/services/agentPixCorrection');
const { affiliateTraceabilityFixture } = require('./helpers/affiliateTraceabilityFixture');
const ID = 'f308db32-a66e-48c4-9ef2-7e5fb8cf8ca4', PAY = 'pay_mock_correction', PHONE = '5562999991234';
const original = () => ({ nome: 'PRIVATE CUSTOMER', telefone: PHONE, cpf: 'PRIVATE CPF', email: 'PRIVATE EMAIL', status: 'aguardando', confirmada: false,
  asaasPaymentId: PAY, formaPagamento: 'PIX', valor: 2410, participantes: 19, adultos: 12, criancas: 7, bariatrica: 0, naoPagante: 0,
  origem: 'checkout', canalOrigem: 'whatsapp', comboId: 'combo', pacoteIds: ['brunch', 'trail'], atividade: 'Brunch + Trilha', data: '2099-12-10', horario: '13:00',
  horariosPorPacote: { brunch: '13:00' }, participantesPorTipo: { a: 12, c: 7 },
  gruposParticipacao: [{ tipo: 'combo', refId: 'combo', nome: 'Brunch + Trilha', pacoteIds: ['brunch', 'trail'], participantesPorTipo: { a: 12, c: 7 }, participantes: 19,
    idadesPorTipo: { c: [8, 8, 10, 10, 10, 10, 10] } }], commercialAttribution: { agencyId: 'PRIVATE AGENCY', commissionRule: { mode: 'percent', value: 10 } } });
const input = (extra = {}) => ({ reservaId: ID, pagamentoId: PAY, telefone: PHONE, sessionId: 'whatsapp_' + PHONE, confirmouResumo: true,
  participantesPorTipo: { a: 12, c: 8 }, idadesPorTipo: { c: [8, 8, 10, 10, 10, 10, 10, 10] }, ...extra });
function setup(options = {}) {
  const fixture = affiliateTraceabilityFixture({ ['reservas/' + ID]: { ...original(), ...options.reservation },
    'pacotes/brunch': { nome: 'Brunch', limite: 100, horarios: ['13:00'] },
    'pacotes/trail': { nome: 'Trilha', limite: 100, modoHorario: 'intervalo', horarioInicio: '09:00', horarioFim: '16:00' },
    'combos/combo': { nome: 'Brunch + Trilha', pacoteIds: ['brunch', 'trail'] },
  });
  let provider = { id: PAY, externalReference: ID, billingType: 'PIX', status: 'PENDING', value: 2410, dueDate: '2099-12-09', split: [{ percentualValue: 1, walletId: 'preserve' }], ...options.payment };
  const calls = [], quotes = [];
  let putCount = 0, getCount = 0, qrCount = 0;
  const deps = { db: fixture.db, now: () => Date.parse('2026-12-03T14:00:00Z'),
    simularReserva: async (received) => {
      quotes.push(structuredClone(received));
      return { disponivel: true, prontoParaPagamento: true, oferta: { tipo: 'combo', id: 'combo', nome: 'Brunch + Trilha', pacoteIds: ['brunch', 'trail'] },
        valor: options.value ?? 2480, participantes: Object.values(received.participantesPorTipo).reduce((a, b) => a + b, 0),
        participantesPorTipo: received.participantesPorTipo, idadesPorTipo: received.idadesPorTipo, horariosPorPacote: { brunch: '13:00' },
        categoriasLegadas: { adultos: received.participantesPorTipo.a, criancas: received.participantesPorTipo.c, bariatrica: 0, naoPagantes: 0 }, data: '2099-12-10', ...options.quote };
    },
    fetch: async (url, request) => {
      assert.match(url, /^https:\/\/api\.asaas\.com\/v3\/payments\/pay_mock_correction(?:\/pixQrCode)?$/);
      const body = request.body ? JSON.parse(request.body) : undefined;
      calls.push({ method: request.method, path: new URL(url).pathname, body });
      const json = (value) => new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/pixQrCode')) {
        qrCount++; if (options.failQR && qrCount === 1) throw new Error('LOCAL_QR_FAILURE');
        return json({ payload: 'NEW_CURRENT_PIX', encodedImage: 'TkVX', expirationDate: '2099-12-09' });
      }
      if (request.method === 'PUT') {
        putCount++; assert.equal('split' in body, false); assert.equal(body.billingType, 'PIX');
        provider = { ...provider, ...body, ...(options.paidAfterPut ? { status: 'RECEIVED' } : {}) };
        if (options.failPutOnce && putCount === 1) throw new Error('LOCAL_LOST_ACK');
        return json(provider);
      }
      assert.equal(request.method, 'GET'); getCount++;
      if (options.getGate && getCount === 1) await options.getGate.promise;
      if (options.failPostGet && getCount === 2) throw new Error('LOCAL_GET_FAILURE');
      if (options.beforeGet) await options.beforeGet(getCount, fixture, provider);
      return json(provider);
    },
  };
  return { ...fixture, deps, calls, quotes, provider: () => provider, setProvider: (patch) => { provider = { ...provider, ...patch }; }, counts: () => ({ putCount, getCount, qrCount }) };
}
test('corrects only the same pending Pix and reservation after provider ACK, ignoring input price and preserving origin/affiliate/split', async () => {
  const f = setup(); const before = f.value('reservas/' + ID);
  const result = await corrigirPixReservaAgente(input({ valor: 1 }), f.deps);
  assert.equal(result.status, 'updated'); assert.equal(result.reservaId, ID); assert.equal(result.cobranca.id, PAY); assert.equal(result.valor, 2480);
  assert.equal(result.participantes, 20); assert.equal(result.snapshot.confirmouResumo, true); assert.equal(result.snapshot.oferta.id, 'combo');
  assert.equal(result.cobranca.pixKey, 'NEW_CURRENT_PIX'); assert.deepEqual(f.calls.map((item) => item.method), ['GET', 'PUT', 'GET', 'GET']);
  assert.deepEqual(f.calls[1].body, { billingType: 'PIX', value: 2480, dueDate: '2099-12-09' });
  const saved = f.value('reservas/' + ID); assert.equal(saved.valor, 2480); assert.equal(saved.participantes, 20); assert.equal(saved.status, 'aguardando');
  assert.deepEqual(saved.commercialAttribution, before.commercialAttribution); assert.equal(saved.origem, before.origem); assert.equal(saved.nome, before.nome);
  assert.deepEqual(saved.gruposParticipacao[0].idadesPorTipo.c, input().idadesPorTipo.c);
  assert.equal(saved.pixCorrecaoPendente, true); assert.equal(saved.pixCorrectionState, 'awaiting_sync');
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|commissionRule|cpf|email|invoiceUrl|access_token/);
  await concluirSincronizacaoPixCorrigido(ID, result.operationId, f.deps);
  assert.equal(f.value('reservas/' + ID).pixCorrectionState, 'completed'); assert.equal(f.value('reservas/' + ID).pixCorrecaoPendente, false);
});

test('correction rechecks the last seats transactionally before changing the existing Pix', async () => {
  const f = setup();
  f.rows.set('pacotes/brunch', { nome: 'Brunch', limite: 19, horarios: ['13:00'] });
  await assert.rejects(corrigirPixReservaAgente(input(), f.deps), { code: 'BOOKING_CAPACITY_EXCEEDED' });
  assert.equal(f.calls.length, 0);
  assert.equal(f.value('reservas/' + ID).participantes, 19);
  assert.equal(f.value('reservas/' + ID).pixCorrecaoPendente, undefined);
});
test('wrong verified phone/session/payment, missing confirmation, changed schedule and multi-group reject without provider writes', async () => {
  for (const [patch, code] of [[{ telefone: '5561888887777' }, 'AGENT_PIX_PHONE_MISMATCH'], [{ sessionId: 'whatsapp_5561888887777' }, 'AGENT_PIX_SESSION_MISMATCH'],
    [{ pagamentoId: 'pay_other' }, 'AGENT_PIX_PAYMENT_MISMATCH'], [{ confirmouResumo: false }, 'AGENT_PIX_SUMMARY_CONFIRMATION_REQUIRED'],
    [{ data: '2099-12-11' }, 'AGENT_PIX_SCHEDULE_CHANGE_UNSUPPORTED']]) {
    const f = setup(); await assert.rejects(corrigirPixReservaAgente(input(patch), f.deps), { code }); assert.equal(f.calls.length, 0);
  }
  const f = setup({ reservation: { gruposParticipacao: [{}, {}] } });
  await assert.rejects(corrigirPixReservaAgente(input(), f.deps), { code: 'AGENT_PIX_MULTI_GROUP_UNSUPPORTED' }); assert.equal(f.calls.length, 0);
});
test('test mode simulates a quote without provider calls, operation records or reservation writes', async () => {
  const f = setup(), before = structuredClone([...f.rows]);
  assert.equal((await corrigirPixReservaAgente(input({ mode: 'test' }), f.deps)).status, 'simulation');
  assert.equal(f.calls.length, 0); assert.deepEqual([...f.rows], before);
});
test('changed customer preferences or contact fields are rejected rather than silently ignored', async () => {
  for (const change of [{ nome: 'Other Person' }, { email: 'other@example.test' }, { cpf: '11122233344' }, { temPet: true },
    { perguntasPersonalizadas: [{ resposta: 'Changed' }] }, { confirmouCarteirinhaBariatrica: true }, { whatsappMarketingOptIn: true }]) {
    const f = setup(); await assert.rejects(corrigirPixReservaAgente(input(change), f.deps), { code: 'AGENT_PIX_FIELDS_UNSUPPORTED' });
    assert.equal(f.calls.length, 0);
  }
  const f = setup();
  assert.equal((await corrigirPixReservaAgente(input({ nome: ' PRIVATE CUSTOMER ', email: 'private email', temPet: false }), f.deps)).status, 'updated');
});
test('recovers stored ages from participation group and refuses incomplete/newly unavailable quotes before payment mutation', async () => {
  const f = setup(); const requested = input(); delete requested.idadesPorTipo;
  await corrigirPixReservaAgente(requested, f.deps);
  assert.deepEqual(f.quotes[0].idadesPorTipo, original().gruposParticipacao[0].idadesPorTipo);
  for (const [quote, code] of [[{ disponivel: false }, 'AGENT_PIX_AVAILABILITY_CHANGED'], [{ prontoParaPagamento: false }, 'AGENT_PIX_DATA_INCOMPLETE']]) {
    const other = setup({ quote }); await assert.rejects(corrigirPixReservaAgente(input(), other.deps), { code }); assert.equal(other.calls.length, 0);
  }
});
test('provider paid before correction blocks updating and never silently replaces original composition', async () => {
  const f = setup({ payment: { status: 'RECEIVED' } });
  await assert.rejects(corrigirPixReservaAgente(input(), f.deps), { code: 'AGENT_PIX_ALREADY_PAID' });
  assert.equal(f.counts().putCount, 0); assert.equal(f.value('reservas/' + ID).valor, 2410);
});
test('provider identity, method, original amount and terminal state are verified before PUT', async () => {
  for (const payment of [{ externalReference: 'other-reservation' }, { billingType: 'CREDIT_CARD' }, { value: 1 }, { value: 2480 }, { status: 'REFUNDED' }, { deleted: true }]) {
    const f = setup({ payment }); await assert.rejects(corrigirPixReservaAgente(input(), f.deps)); assert.equal(f.counts().putCount, 0);
    assert.equal(f.value('reservas/' + ID).valor, 2410);
  }
});
test('payment at original amount while PUT is uncertain never commits corrected participants or emits a new QR', async () => {
  const f = setup({ failPutOnce: true });
  assert.equal((await corrigirPixReservaAgente(input(), f.deps)).status, 'reconciling');
  f.setProvider({ value: 2410, status: 'RECEIVED' });
  await assert.rejects(corrigirPixReservaAgente(input(), f.deps), { code: 'AGENT_PIX_ALREADY_PAID' });
  assert.equal(f.value('reservas/' + ID).valor, 2410); assert.equal(f.value('reservas/' + ID).participantes, 19); assert.equal(f.counts().qrCount, 0);
});
test('lost PUT ACK returns durable reconciliation and recovers same charge without another PUT', async () => {
  const f = setup({ failPutOnce: true });
  const first = await corrigirPixReservaAgente(input(), f.deps); assert.equal(first.status, 'reconciling');
  assert.equal(f.value('reservas/' + ID).valor, 2410); assert.equal(f.value('reservas/' + ID).pixCorrectionState, 'reconciling');
  const recovered = await corrigirPixReservaAgente(input(), f.deps); assert.equal(recovered.status, 'updated');
  assert.equal(f.counts().putCount, 1); assert.equal(f.value('reservas/' + ID).valor, 2480);
});
test('post-ACK GET failure never commits composition until a later provider revalidation succeeds', async () => {
  const f = setup({ failPostGet: true });
  assert.equal((await corrigirPixReservaAgente(input(), f.deps)).status, 'reconciling');
  assert.equal(f.value('reservas/' + ID).valor, 2410);
  assert.equal((await corrigirPixReservaAgente(input(), f.deps)).status, 'updated'); assert.equal(f.counts().putCount, 1);
});
test('QR failure preserves updated composition under a guard and replay refreshes QR without updating payment again', async () => {
  const f = setup({ failQR: true });
  const first = await corrigirPixReservaAgente(input(), f.deps); assert.equal(first.status, 'reconciling');
  assert.equal(f.value('reservas/' + ID).valor, 2480); assert.equal(f.value('reservas/' + ID).pixCorrecaoPendente, true);
  const recovered = await corrigirPixReservaAgente(input(), f.deps); assert.equal(recovered.status, 'updated');
  assert.equal(f.counts().putCount, 1); assert.equal(f.counts().qrCount, 2);
});
test('payment at the corrected amount during provider update is recoverable without refund or a second charge', async () => {
  const f = setup({ paidAfterPut: true });
  const result = await corrigirPixReservaAgente(input(), f.deps);
  assert.equal(result.status, 'updated'); assert.equal(result.cobranca.status, 'RECEIVED'); assert.equal(f.value('reservas/' + ID).valor, 2480);
  assert.equal(f.counts().putCount, 1);
});
test('concurrent identical calls share a durable operation lock; different target cannot bypass it', async () => {
  let release; const getGate = { promise: new Promise((resolve) => { release = resolve; }) };
  const f = setup({ getGate }); const first = corrigirPixReservaAgente(input(), f.deps);
  while (!f.counts().getCount) await new Promise(setImmediate);
  const repeated = await corrigirPixReservaAgente(input(), f.deps); assert.equal(repeated.status, 'reconciling');
  await assert.rejects(corrigirPixReservaAgente(input({ participantesPorTipo: { a: 13, c: 8 } }), f.deps), { code: 'AGENT_PIX_CORRECTION_IN_PROGRESS' });
  release(); assert.equal((await first).status, 'updated'); assert.equal(f.counts().putCount, 1);
});
test('completed paid operation refuses another QR and stale operation cannot overwrite a later correction', async () => {
  const f = setup(); const first = await corrigirPixReservaAgente(input(), f.deps);
  await concluirSincronizacaoPixCorrigido(ID, first.operationId, f.deps);
  const next = await corrigirPixReservaAgente(input({ participantesPorTipo: { a: 13, c: 8 } }), f.deps);
  await concluirSincronizacaoPixCorrigido(ID, next.operationId, f.deps);
  await assert.rejects(corrigirPixReservaAgente(input(), f.deps), { code: 'AGENT_PIX_OPERATION_SUPERSEDED' });
  f.rows.get('reservas/' + ID).status = 'pago';
  await assert.rejects(corrigirPixReservaAgente(input({ participantesPorTipo: { a: 13, c: 8 } }), f.deps), { code: 'AGENT_PIX_ALREADY_PAID' });
});
