const test = require('node:test');
const assert = require('node:assert/strict');
const { perfisFiscaisReserva, ratearReserva } = require('../dist/services/fiscalReservas');
const { verificarPagamentoReserva } = require('../dist/services/fiscalReservaPagamento');
const { operacoesDaReserva } = require('../dist/services/fiscalWorkflow');
const { configInicial } = require('../dist/services/fiscalDocument');

test('reconhece experiências e exige rateio exato do combo', () => {
  assert.deepEqual(perfisFiscaisReserva(['Trilha Ecológica', 'Brunch Gastronômico']), ['trilha', 'brunch']);
  assert.deepEqual(ratearReserva(4000, ['trilha']), { trilha: 4000, brunch: 0 });
  assert.throws(() => perfisFiscaisReserva(['Outro passeio']), /classificação/);
  assert.throws(() => ratearReserva(16001, ['trilha', 'brunch']), /rateio/);
  assert.deepEqual(ratearReserva(16001, ['trilha', 'brunch'], 3000), { trilha: 3000, brunch: 13001 });
});

test('só aceita pagamento efetivo do mesmo pedido e valor sem estorno', async () => {
  const previousFetch = global.fetch;
  const previousKey = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'fixture';
  const reserva = { status: 'pago', valor: 40.01, asaasPaymentId: 'pay_exemplo' };
  const baseline = { id: 'pay_exemplo', externalReference: 'reserva-exemplo', status: 'RECEIVED', value: 40.01, billingType: 'PIX' };
  let resposta = baseline;
  global.fetch = async (url, options) => {
    assert.equal(url, 'https://api.asaas.com/v3/payments/pay_exemplo');
    assert.equal(options.method, undefined);
    return Response.json(resposta);
  };
  try {
    assert.deepEqual(await verificarPagamentoReserva('reserva-exemplo', reserva, 'pay_exemplo'), { centavos: 4001, billingType: 'PIX' });
    for (const patch of [{ status: 'PENDING' }, { value: 40.00 }, { externalReference: 'outra-reserva' }, { refunds: [{}] }, { deleted: true }]) {
      resposta = { ...baseline, ...patch };
      await assert.rejects(verificarPagamentoReserva('reserva-exemplo', reserva, 'pay_exemplo'), /não confirmou/);
    }
    await assert.rejects(verificarPagamentoReserva('reserva-exemplo', { ...reserva, status: 'cancelada' }, 'pay_exemplo'), /precisa estar paga/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.ASAAS_API_KEY;
    else process.env.ASAAS_API_KEY = previousKey;
  }
});

test('repetições da cobrança e troca de modelo de produto mantêm uma referência por parcela', () => {
  const db = { collection: name => ({ doc: id => ({ id, name }) }) };
  const configurar = (produto, cobranca) => operacoesDaReserva(db, 'reserva-exemplo', [
    { modelo: 'nfse', ambiente: 'producao', centavos: 3000 }, { modelo: produto, ambiente: 'producao', centavos: 13000 },
  ], configInicial, { id: cobranca, centavos: 16000 });
  const primeira = configurar('nfce', 'pay_a');
  const repetida = configurar('nfe', 'pay_b');
  assert.deepEqual(primeira.map(op => op.ref.id), repetida.map(op => op.ref.id));
  assert.notEqual(primeira[0].ref.id, primeira[1].ref.id);
  assert.equal(primeira[0].dados.reservaCentavos, 16000);
  assert.equal(primeira[0].dados.referenciaVenda, 'RESERVA-RESERVA-EXEMPLO-TRILHA');
});
