const test = require('node:test');
const assert = require('node:assert/strict');
const { competenciaNfseReserva, prepararReserva } = require('../dist/services/fiscalReservas');
const { perfisFiscaisReserva, ratearComposicao } = require('../dist/services/fiscalReservaComposicao');
const { obterVinculoReserva, verificarPagamentoReserva } = require('../dist/services/fiscalReservaPagamento');
const fiscalWorkflow = require('../dist/services/fiscalWorkflow');
const { operacoesDaReserva } = fiscalWorkflow;
const firebaseAdmin = require('../dist/services/firebaseAdmin');
const { FieldValue } = require('firebase-admin/firestore');
const { configInicial } = require('../dist/services/fiscalDocument');

const precos = {
  brunch: { nome: 'Brunch Gastronômico', precosPorTipo: { adulto: 130, crianca: 55, cortesia: 0 } },
  trilha: { nome: 'Trilha Ecológica', precosPorTipo: { adulto: 40, crianca: 20, cortesia: 0 } },
  combo: { pacoteIds: ['brunch', 'trilha'], precosPorTipo: { adulto: 160, crianca: 70, cortesia: 0 } },
};
const grupo = { tipo: 'combo', refId: 'combo', pacoteIds: precos.combo.pacoteIds, participantesPorTipo: { adulto: 1, crianca: 1, cortesia: 1 }, participantes: 3 };
test('calcula o combo pelas categorias, inclui a cortesia e concilia o valor pago em centavos', () => {
  assert.deepEqual(perfisFiscaisReserva(['Trilha Ecológica', 'Brunch Gastronômico']), ['trilha', 'brunch']);
  assert.throws(() => perfisFiscaisReserva(['Outro passeio']), /classificação/);
  const pacotes = new Map([['brunch', precos.brunch], ['trilha', precos.trilha]]);
  const combos = new Map([['combo', precos.combo]]);
  const avulso = { tipo: 'pacote', refId: 'trilha', pacoteIds: ['trilha'], participantesPorTipo: { crianca: 1 }, participantes: 1 };
  assert.deepEqual(ratearComposicao(23000, [grupo], pacotes, combos), { trilha: 5632, brunch: 17368 });
  assert.deepEqual(ratearComposicao(25000, [grupo, avulso], pacotes, combos), { trilha: 7632, brunch: 17368 });
  assert.throws(() => ratearComposicao(23001, [grupo], pacotes, combos), /fechar com o total pago/);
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

test('recupera o comprovante Pix pela transação vinculada quando a consulta de faturamento falha', async t => {
  const antes = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'fixture';
  t.after(() => { if (antes === undefined) delete process.env.ASAAS_API_KEY; else process.env.ASAAS_API_KEY = antes; });
  const endToEndIdentifier = 'E0000000000000000000000000000123';
  let payment = 'pay_correto';
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/billingInfo')) return new Response(null, { status: 400 });
    assert.ok(url.endsWith('/pix/transactions/pix_correto'));
    return Response.json({ id: 'pix_correto', payment, status: 'DONE', value: 230, endToEndIdentifier });
  });
  const pago = { centavos: 23000, billingType: 'PIX', pixTransaction: 'pix_correto' };
  assert.deepEqual(await obterVinculoReserva('pay_correto', pago), { cnpj: '19540550000121', autorizacao: endToEndIdentifier });
  payment = 'pay_incorreto';
  assert.equal(await obterVinculoReserva('pay_correto', pago), undefined);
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

test('competência da NFS-e respeita a virada de mês no horário de Brasília', () => {
  const agora = new Date('2027-01-01T01:30:00.000Z');
  assert.equal(competenciaNfseReserva('2026-12', agora), '2026-12');
  assert.throws(() => competenciaNfseReserva('2027-01', agora), /mês futuro/);
  assert.throws(() => competenciaNfseReserva('2026-13', agora), /ano e mês/);
});

test('reserva futura já programada dispara imediatamente após confirmar o pagamento e mantém emissão única', async t => {
  const agora = new Date('2026-12-19T18:00:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: agora });
  const id = 'reserva-exemplo';
  const key = `_fiscal_reservas/${id}`;
  const dados = new Map([
    [key, { pagamentoId: 'pay_exemplo', pagoEm: Date.now(), estado: 'programada', proxima: Date.parse('2026-12-22T03:00:00Z') }],
    [`reservas/${id}`, { nome: 'Pessoa Teste', cpf: '52998224725', asaasPaymentId: 'pay_exemplo', status: 'pago', valor: 40, data: '2026-12-22', atividade: 'Trilha Ecológica' }],
    ['_fiscal_config/regras', { ...configInicial, trilha: { ...configInicial.trilha, aprovada: true } }],
  ]);
  const snapshot = ref => ({ id: ref.id, exists: dados.has(ref.key), data: () => dados.get(ref.key), get: field => dados.get(ref.key)?.[field] });
  let transacao = Promise.resolve();
  const banco = {
    getAll: async (...refs) => refs.map(snapshot),
    collection: prefix => ({ doc: id => {
      const ref = { id, key: `${prefix}/${id}` };
      return { ...ref, get: async () => snapshot(ref) };
    } }),
    runTransaction(operation) {
      const atual = transacao.then(() => operation({
        get: async ref => snapshot(ref), getAll: async (...refs) => refs.map(snapshot),
        create(ref, values) { assert.equal(dados.has(ref.key), false); dados.set(ref.key, values); },
        update(ref, values) {
          const atualizados = { ...dados.get(ref.key) };
          for (const [field, value] of Object.entries(values)) {
            if (value instanceof FieldValue && value.isEqual(FieldValue.delete())) delete atualizados[field];
            else atualizados[field] = value;
          }
          dados.set(ref.key, atualizados);
        },
      }));
      transacao = atual.catch(() => undefined);
      return atual;
    },
  };
  const disparos = [];
  t.mock.method(firebaseAdmin, 'obterFirestoreAdmin', () => banco);
  t.mock.method(fiscalWorkflow, 'processarOperacaoFiscal', async id => disparos.push(id));
  const antes = { ASAAS_API_KEY: process.env.ASAAS_API_KEY, NOTAS_DEV_API_KEY: process.env.NOTAS_DEV_API_KEY, NOTAS_DEV_EMPRESA_ID: process.env.NOTAS_DEV_EMPRESA_ID };
  Object.assign(process.env, { ASAAS_API_KEY: 'fixture', NOTAS_DEV_API_KEY: 'fixture', NOTAS_DEV_EMPRESA_ID: 'fixture' });
  t.after(() => { for (const [campo, valor] of Object.entries(antes)) { if (valor === undefined) delete process.env[campo]; else process.env[campo] = valor; } });
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/payments/pay_exemplo')) return Response.json({ id: 'pay_exemplo', externalReference: id, status: 'RECEIVED', value: dados.get(`reservas/${id}`).valor, billingType: 'PIX' });
    if (url.endsWith('/billingInfo')) return Response.json({ pix: { endToEndIdentifier: 'E0000000000000000000000000000123', cnpjCredenciadora: '11222333000181' } });
    if (url.endsWith('/certificado')) return Response.json({ certificado: { definido: true, status: 'ok' } });
    if (url.endsWith('/prontidao')) return Response.json({ prontidao: { pronto: true } });
    if (url.endsWith('/emitente')) return Response.json({ emitente: { ie: '123', uf: 'GO', crt: 1, csc_definido: true,
      tipos_disponiveis: ['nfce'], series: [{ ambiente: 'producao', modelo: 'nfce', serie: 5, proximo: 1 }] } });
    assert.ok(url.endsWith('/saldo'));
    return Response.json({ notas_disponiveis: 6 });
  });
  await Promise.all([prepararReserva(id), prepararReserva(id)]);
  const trabalho = dados.get(key);
  assert.equal(trabalho.estado, 'enviada');
  assert.deepEqual(disparos, trabalho.operacoes);
  assert.equal(disparos.length, 1);
  const nota = dados.get(`_fiscal_operacoes/${disparos[0]}`);
  assert.equal(nota.ambiente, 'producao');
  assert.equal(nota.doc.payload.competencia_fiscal, '2026-12');
  assert.equal(nota.proxima, Date.now());

  dados.delete(`_fiscal_operacoes/${disparos[0]}`);
  disparos.length = 0;
  dados.set(key, { pagamentoId: 'pay_exemplo', estado: 'pendencia', motivo: 'Informe a parcela da trilha conforme o rateio aprovado. O restante será lançado no brunch.' });
  dados.set(`reservas/${id}`, { ...dados.get(`reservas/${id}`), valor: 230, gruposParticipacao: [grupo] });
  dados.set('pacotes/brunch', precos.brunch);
  dados.set('pacotes/trilha', precos.trilha);
  dados.set('combos/combo', precos.combo);
  dados.set('_fiscal_config/regras', { ...dados.get('_fiscal_config/regras'), brunch: { ...configInicial.brunch, aprovada: true } });
  await Promise.all([prepararReserva(id), prepararReserva(id)]);
  const reprocessada = dados.get(key);
  assert.equal(reprocessada.estado, 'enviada', reprocessada.motivo);
  assert.deepEqual(reprocessada.parcelas, { trilha: 5632, brunch: 17368 });
  assert.equal(disparos.length, 2);
});
