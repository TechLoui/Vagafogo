const test = require('node:test');
const assert = require('node:assert/strict');
const { competenciaNfseReserva, listarReservasFiscais, prepararReserva, revisarReservaFiscal } = require('../dist/services/fiscalReservas');
const { chaveComposicaoFiscal, perfisFiscaisReserva, ratearComposicao, resolverParcelasReserva } = require('../dist/services/fiscalReservaComposicao');
const { chaveAgendaFiscal, horarioFiscalReserva, instanteFiscalReserva } = require('../dist/services/fiscalReservaAgenda');
const { motivoPagamentoReservaAnterior, obterVinculoReserva, PagamentoReservaNaoConferido, verificarPagamentoReserva } = require('../dist/services/fiscalReservaPagamento');
const fiscalWorkflow = require('../dist/services/fiscalWorkflow');
const { operacoesDaReserva, podeCorrigirPresencaReserva } = fiscalWorkflow;
const firebaseAdmin = require('../dist/services/firebaseAdmin');
const { FieldValue } = require('firebase-admin/firestore');
const { configInicial } = require('../dist/services/fiscalDocument');

const precos = {
  brunch: { nome: 'Brunch Gastronômico', precosPorTipo: { adulto: 130, crianca: 55, cortesia: 0 } },
  trilha: { nome: 'Trilha Ecológica', precosPorTipo: { adulto: 40, crianca: 20, cortesia: 0 } },
  combo: { pacoteIds: ['brunch', 'trilha'], precosPorTipo: { adulto: 160, crianca: 70, cortesia: 0 } },
};
const grupo = { tipo: 'combo', refId: 'combo', pacoteIds: precos.combo.pacoteIds, participantesPorTipo: { adulto: 1, crianca: 1, cortesia: 1 }, participantes: 3 };
const itensCombo = [{ quantidade: 1, centavos: 12235 }, { quantidade: 1, centavos: 5133 }];
test('calcula o combo pelas categorias, inclui a cortesia e concilia o valor pago em centavos', () => {
  assert.deepEqual(perfisFiscaisReserva(['Trilha Ecológica', 'Brunch Gastronômico']), ['trilha', 'brunch']);
  assert.throws(() => perfisFiscaisReserva(['Outro passeio']), /classificação/);
  const pacotes = new Map([['brunch', precos.brunch], ['trilha', precos.trilha]]);
  const combos = new Map([['combo', precos.combo]]);
  const avulso = { tipo: 'pacote', refId: 'trilha', pacoteIds: ['trilha'], participantesPorTipo: { crianca: 1 }, participantes: 1 };
  assert.deepEqual(ratearComposicao(23000, [grupo], pacotes, combos), { trilha: 5632, brunch: 17368, itensBrunch: itensCombo });
  assert.deepEqual(ratearComposicao(25000, [grupo, avulso], pacotes, combos), { trilha: 7632, brunch: 17368, itensBrunch: itensCombo });
  assert.throws(() => ratearComposicao(23001, [grupo], pacotes, combos), /fechar com o total pago/);
});

test('mantém os valores unitários registrados na compra mesmo se o catálogo mudar', async () => {
  const parcelas = { trilha: 0, brunch: 26000, itensBrunch: [{ quantidade: 2, centavos: 13000 }] };
  assert.deepEqual(await resolverParcelasReserva({}, {}, 26000, parcelas), parcelas);
  await assert.rejects(resolverParcelasReserva({}, {}, 26000, { ...parcelas,
    itensBrunch: [{ quantidade: 2, centavos: 12000 }] }), /fechar com o total pago/);
});

test('usa os participantes pagantes de reservas antigas com uma única categoria de preço conhecida', async () => {
  const antiga = { atividade: 'Brunch Gastronômico', adultos: 2, naoPagante: 1, participantes: 3 };
  assert.deepEqual(await resolverParcelasReserva({}, antiga, 26000), {
    trilha: 0, brunch: 26000, itensBrunch: [{ quantidade: 2, centavos: 13000 }],
  });
  await assert.rejects(resolverParcelasReserva({}, { ...antiga, adultos: 1, criancas: 1 }, 18500), /fechar com o total pago/);
  await assert.rejects(resolverParcelasReserva({}, antiga, 26001), /fechar com o total pago/);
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
    for (const [patch, mensagem] of [
      [{ status: 'PENDING' }, /aguardando pagamento/], [{ value: 40.00 }, /40,00.*40,01/],
      [{ externalReference: 'outra-reserva' }, /não corresponde/], [{ refunds: [{}] }, /estorno registrado/],
      [{ deleted: true }, /excluída/], [{ value: null }, /valor inválido/],
    ]) {
      resposta = { ...baseline, ...patch };
      await assert.rejects(verificarPagamentoReserva('reserva-exemplo', reserva, 'pay_exemplo'), error => {
        assert.ok(error instanceof PagamentoReservaNaoConferido);
        assert.match(error.message, mensagem);
        return true;
      });
    }
    await assert.rejects(verificarPagamentoReserva('reserva-exemplo', { ...reserva, status: 'cancelada' }, 'pay_exemplo'), /precisa estar paga/);
  } finally {
    global.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.ASAAS_API_KEY;
    else process.env.ASAAS_API_KEY = previousKey;
  }
});

test('listagem fiscal omite rateio desatualizado e distingue reserva ausente de venda com valor zero', async t => {
  const id = 'reserva-exemplo';
  const parcelas = { brunch: 26444, trilha: 7556 };
  const reserva = { status: 'pago', valor: 340, participantes: 2, participantesPorTipo: { adulto: 2 }, asaasPaymentId: 'pay_exemplo' };
  const job = { estado: 'pendencia', pagoEm: Date.now(), pagamentoId: 'pay_exemplo', parcelas,
    chaveComposicao: chaveComposicaoFiscal(reserva), operacoes: ['nota-original'] };
  const registros = new Map([
    [`_fiscal_reservas/${id}`, job], [`reservas/${id}`, reserva],
    ['_fiscal_operacoes/nota-original', { modelo: 'nfse', ambiente: 'producao', centavos: 7556, estado: 'autorizada', notaId: 'nota-trilha' }],
  ]);
  const snapshot = ref => ({ id: ref.id, exists: registros.has(ref.path), data: () => registros.get(ref.path), get: key => registros.get(ref.path)?.[key] });
  const banco = {
    collection(name) {
      return { orderBy() { return this; }, limit() { return this; },
        doc(id) { const ref = { id, path: `${name}/${id}` }; return { ...ref, get: async () => snapshot(ref) }; } };
    },
    getAll: async (...refs) => refs.map(snapshot),
  };
  t.mock.method(firebaseAdmin, 'obterFirestoreAdmin', () => banco);
  const consultar = async () => (await listarReservasFiscais(0, id)).reservas[0];
  assert.deepEqual((await consultar()).parcelas, parcelas);
  registros.set(`reservas/${id}`, { ...reserva, participantes: 5, valor: 900 });
  const alterada = await consultar();
  assert.equal(alterada.centavos, 90000);
  assert.equal(alterada.parcelas, undefined);
  assert.equal(alterada.referenciaAsaas, 'pay_exemplo');
  registros.set(`reservas/${id}`, { ...reserva, participantes: 5 });
  assert.equal((await consultar()).parcelas, undefined);
  registros.set(`reservas/${id}`, { ...reserva, asaasPaymentId: 'pay_outro' });
  assert.equal((await consultar()).parcelas, undefined);
  registros.delete(`reservas/${id}`);
  const ausente = await consultar();
  assert.equal(ausente.centavos, null);
  assert.equal(ausente.estado, 'origem_indisponivel');
  assert.equal(ausente.origemIndisponivel, true);
  assert.equal(ausente.parcelas, undefined);
  assert.equal(ausente.documentos[0].notaId, 'nota-trilha');
});

test('pendência antiga é conferida uma vez e mostra R$ 340 cobrados contra R$ 900 no cadastro', async t => {
  const id = 'reserva-divergente';
  const reserva = { status: 'pago', valor: 900, asaasPaymentId: 'pay_exemplo', data: '2099-01-01' };
  let job = { pagamentoId: 'pay_exemplo', estado: 'pendencia', motivo: motivoPagamentoReservaAnterior };
  const snapshot = ref => ({ exists: ref.id === id, data: () => ref.collection === 'reservas' ? reserva : job,
    get: field => (ref.collection === 'reservas' ? reserva : job)[field] });
  const banco = {
    collection: collection => ({ doc: id => { const ref = { collection, id }; return { ...ref, get: async () => snapshot(ref) }; } }),
    runTransaction: operation => operation({ get: async ref => snapshot(ref), update: (_ref, values) => {
      job = { ...job };
      for (const [field, value] of Object.entries(values)) {
        if (value instanceof FieldValue && value.isEqual(FieldValue.delete())) delete job[field];
        else job[field] = value;
      }
    } }),
  };
  const previousKey = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'fixture';
  t.after(() => { if (previousKey === undefined) delete process.env.ASAAS_API_KEY; else process.env.ASAAS_API_KEY = previousKey; });
  t.mock.method(firebaseAdmin, 'obterFirestoreAdmin', () => banco);
  const request = t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.asaas.com/v3/payments/pay_exemplo');
    assert.equal(options.method, undefined);
    return Response.json({ id: 'pay_exemplo', externalReference: id, value: 340, status: 'CONFIRMED', billingType: 'CREDIT_CARD' });
  });
  const enviar = t.mock.method(fiscalWorkflow, 'processarOperacaoFiscal', async () => assert.fail('Pagamento divergente bloqueia o envio.'));
  await prepararReserva(id);
  assert.equal(job.estado, 'pendencia');
  assert.equal(job.pendencia, 'pagamento');
  assert.match(job.motivo, /340,00.*900,00/);
  assert.equal(job.proxima, undefined);
  assert.equal(reserva.valor, 900);
  assert.equal(enviar.mock.callCount(), 0);
  await prepararReserva(id);
  assert.equal(request.mock.callCount(), 1);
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

test('prefere a autorização de cartão e usa a cobrança confirmada como referência na ausência dela', async t => {
  const antes = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'fixture';
  t.after(() => { if (antes === undefined) delete process.env.ASAAS_API_KEY; else process.env.ASAAS_API_KEY = antes; });
  let dados = { authorizationCode: 'AUTH-REAL', acquirerCnpj: '11222333000181' };
  t.mock.method(global, 'fetch', async url => {
    assert.match(url, /\/payments\/pay_[-\w]+\/billingInfo$/);
    return Response.json({ creditCard: dados });
  });
  const pago = { centavos: 26000, billingType: 'CREDIT_CARD' };
  assert.deepEqual(await obterVinculoReserva('pay_correto', pago), { cnpj: '11222333000181', autorizacao: 'AUTH-REAL' });
  dados = { authorizationCode: 'pay_outra_cobranca', acquirerCnpj: '', creditCardToken: 'token-sem-vinculo' };
  assert.deepEqual(await obterVinculoReserva('pay_correto', pago), { cnpj: '19540550000121', autorizacao: 'pay_correto' });
  assert.equal(await obterVinculoReserva('pay_correto', { ...pago, billingType: 'PIX' }), undefined);
  assert.equal(await obterVinculoReserva('pay_' + 'a'.repeat(29), pago), undefined);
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

test('só corrige a NFC-e rejeitada por presença, preservando notas autorizadas e envios incertos', () => {
  const nota = { ambiente: 'producao', modelo: 'nfce', estado: 'rejeitada', motivo: 'Retorno: 717 emitida em operação não permitida',
    reservaId: 'reserva-exemplo', pagamentoId: 'pay_a', centavos: 17368 };
  const pode = notaAtual => podeCorrigirPresencaReserva(notaAtual, 'reserva-exemplo', 'pay_a', 17368);
  assert.equal(pode(nota), true);
  for (const alteracao of [{ estado: 'autorizada' }, { estado: 'incerto' }, { modelo: 'nfse' }, { pagamentoId: 'pay_b' }, { centavos: 23000 }, { motivo: 'Rejeição 123' }]) {
    assert.equal(pode({ ...nota, ...alteracao }), false);
  }
});

test('competência da NFS-e respeita a virada de mês no horário de Brasília', () => {
  const agora = new Date('2027-01-01T01:30:00.000Z');
  assert.equal(competenciaNfseReserva('2026-12', agora), '2026-12');
  assert.throws(() => competenciaNfseReserva('2027-01', agora), /mês futuro/);
  assert.throws(() => competenciaNfseReserva('2026-13', agora), /ano e mês/);
});

test('agenda fiscal interpreta hora de Goiás, horários por pacote e início da janela da trilha', () => {
  const reserva = { data: '2026-12-22', horario: 'Sem horário específico', horariosPorPacote: { brunch: '11h30' } };
  assert.equal(instanteFiscalReserva(reserva, horarioFiscalReserva(reserva)), Date.parse('2026-12-22T14:30:00Z'));
  assert.equal(horarioFiscalReserva({ data: reserva.data }, '09:00'), '09:00');
  assert.equal(horarioFiscalReserva({ horario: '99:00' }), undefined);
  assert.equal(instanteFiscalReserva({ data: '2026-02-30' }, '09:00'), undefined);
});

test('reserva paga emite no horário, preserva a nota autorizada e repara só o brunch legado rejeitado', async t => {
  const agora = new Date('2026-12-19T18:00:00.000Z');
  t.mock.timers.enable({ apis: ['Date'], now: agora });
  const id = 'reserva-exemplo';
  const key = `_fiscal_reservas/${id}`;
  const dados = new Map([
    [key, { pagamentoId: 'pay_exemplo', pagoEm: Date.now(), estado: 'programada', proxima: Date.parse('2026-12-22T03:00:00Z') }],
    [`reservas/${id}`, { nome: 'Pessoa Teste', cpf: '52998224725', asaasPaymentId: 'pay_exemplo', status: 'pago', valor: 40, data: '2026-12-22', horario: '11:00', atividade: 'Trilha Ecológica' }],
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
        set(ref, values) { dados.set(ref.key, values); },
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
  let meio = 'PIX';
  let pixDisponivel = true;
  t.mock.method(global, 'fetch', async url => {
    if (url.endsWith('/payments/pay_exemplo')) return Response.json({ id: 'pay_exemplo', externalReference: id, status: 'RECEIVED', value: dados.get(`reservas/${id}`).valor, billingType: meio });
    if (url.endsWith('/billingInfo')) return meio === 'PIX'
      ? Response.json(pixDisponivel ? { pix: { endToEndIdentifier: 'E0000000000000000000000000000123', cnpjCredenciadora: '11222333000181' } } : {})
      : Response.json({ creditCard: { creditCardNumber: '9999', creditCardBrand: 'VISA', creditCardToken: 'token-sem-vinculo' } });
    if (url.endsWith('/certificado')) return Response.json({ certificado: { definido: true, status: 'ok' } });
    if (url.endsWith('/prontidao')) return Response.json({ prontidao: { pronto: true } });
    if (url.endsWith('/emitente')) return Response.json({ emitente: { ie: '123', uf: 'GO', crt: 1, csc_definido: true,
      tipos_disponiveis: ['nfce'], series: [{ ambiente: 'producao', modelo: 'nfce', serie: 5, proximo: 1 }] } });
    assert.ok(url.endsWith('/saldo'));
    return Response.json({ notas_disponiveis: 6 });
  });
  await Promise.all([prepararReserva(id, chaveAgendaFiscal(dados.get(`reservas/${id}`))), prepararReserva(id)]);
  assert.equal(dados.get(key).estado, 'programada');
  assert.deepEqual(dados.get(key).parcelas, { trilha: 4000, brunch: 0 });
  assert.equal(dados.get(key).agendadaPara, Date.parse('2026-12-22T14:00:00Z'));
  t.mock.timers.setTime(Date.parse('2026-12-22T13:59:59Z'));
  await prepararReserva(id);
  assert.equal(disparos.length, 0);
  t.mock.timers.setTime(Date.parse('2026-12-22T14:00:00Z'));
  await Promise.all([prepararReserva(id), prepararReserva(id)]);
  const trabalho = dados.get(key);
  assert.equal(trabalho.estado, 'enviada');
  assert.deepEqual(disparos, trabalho.operacoes);
  assert.equal(disparos.length, 1);
  const nota = dados.get(`_fiscal_operacoes/${disparos[0]}`);
  assert.equal(nota.ambiente, 'producao');
  assert.equal(nota.doc.payload.competencia_fiscal, '2026-12');
  assert.equal(nota.proxima, Date.now());
  assert.equal(nota.visitaEm, Date.now());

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
  assert.deepEqual(reprocessada.parcelas, { trilha: 5632, brunch: 17368, itensBrunch: itensCombo });
  assert.equal(disparos.length, 2);

  const [trilhaId, brunchId] = disparos;
  const trilhaRef = `_fiscal_operacoes/${trilhaId}`, brunchRef = `_fiscal_operacoes/${brunchId}`;
  dados.set(trilhaRef, { ...dados.get(trilhaRef), estado: 'autorizada', notaId: 'nota-trilha' });
  dados.set(brunchRef, { ...dados.get(brunchRef), estado: 'rejeitada', notaId: 'nota-antiga', motivo: 'Retorno: 717' });
  const submissao = dados.get(brunchRef).submissao;
  delete dados.get(key).processadaNaAgendaEm;
  delete dados.get(key).agendaChave;
  disparos.length = 0;
  const agenda = chaveAgendaFiscal(dados.get(`reservas/${id}`));
  await Promise.all([prepararReserva(id, agenda), prepararReserva(id, agenda)]);
  assert.deepEqual(disparos, [brunchId]);
  assert.equal(dados.get(trilhaRef).notaId, 'nota-trilha');
  assert.equal(dados.get(brunchRef).notaId, undefined);
  assert.notEqual(dados.get(brunchRef).submissao, submissao);
  assert.equal(dados.get(brunchRef).doc.payload.presenca, 1);
  assert.equal(dados.get(brunchRef).rejeicoes[0].notaId, 'nota-antiga');

  const pronta = dados.get(brunchRef);
  dados.set(brunchRef, { ...pronta, doc: undefined, estado: 'rejeitada', tentativas: 1, enviadoEm: Date.now(),
    motivo: 'Saldo insuficiente no Notas Dev.' });
  disparos.length = 0;
  await Promise.all([prepararReserva(id, undefined, true), prepararReserva(id, undefined, true)]);
  assert.deepEqual(disparos, [brunchId]);
  assert.equal(dados.get(brunchRef).submissao, pronta.submissao);
  assert.deepEqual(dados.get(brunchRef).doc, pronta.doc);
  assert.equal(dados.get(trilhaRef).notaId, 'nota-trilha');

  dados.set(key, { pagamentoId: 'pay_exemplo', estado: 'programada', proxima: Date.now() });
  dados.get(`reservas/${id}`).status = 'cancelada';
  await prepararReserva(id);
  assert.equal(dados.get(key).estado, 'pendencia');
  assert.deepEqual(disparos, [brunchId]);

  // A trilha segue enquanto o comprovante do Pix ainda está indisponível.
  dados.delete(trilhaRef);
  dados.delete(brunchRef);
  dados.get(`reservas/${id}`).status = 'pago';
  dados.set(key, { pagamentoId: 'pay_exemplo', estado: 'pendencia', pendencia: 'vinculo',
    motivo: 'O Asaas confirmou o pagamento, mas não retornou os dados do comprovante exigidos para a nota do brunch.' });
  pixDisponivel = false;
  disparos.length = 0;
  await Promise.all([prepararReserva(id), prepararReserva(id)]);
  assert.deepEqual(disparos, [trilhaId]);
  assert.equal(dados.has(brunchRef), false);
  assert.equal(dados.get(key).brunchPendente, true);
  assert.equal(dados.get(key).pendencia, 'vinculo');
  assert.equal(dados.get(key).estado, 'aguardando');
  assert.equal(dados.get(key).proxima, Date.now() + 2 * 60_000);
  dados.set(trilhaRef, { ...dados.get(trilhaRef), estado: 'autorizada', notaId: 'trilha-ja-autorizada' });
  await prepararReserva(id);
  assert.deepEqual(disparos, [trilhaId]);
  await assert.rejects(revisarReservaFiscal(id, { competencia: '2026-12' }), /somente o dado solicitado/);
  await assert.rejects(revisarReservaFiscal(id, { vinculo: { cnpj: '19540550000121', autorizacao: 'pay_outro' } }), /própria reserva/);
  dados.get(`reservas/${id}`).status = 'cancelada';
  await assert.rejects(revisarReservaFiscal(id, {}), /situação da reserva/);
  dados.get(`reservas/${id}`).status = 'pago';
  await revisarReservaFiscal(id, {});
  assert.equal(dados.get(key).proxima, Date.now());
  assert.equal(dados.get(key).tentativas, 1);
  await prepararReserva(id);
  assert.deepEqual(disparos, [trilhaId]);
  assert.equal(dados.get(key).proxima, Date.now() + 5 * 60_000);
  pixDisponivel = true;
  await revisarReservaFiscal(id, {});
  await Promise.all([prepararReserva(id), prepararReserva(id)]);
  assert.deepEqual(disparos, [trilhaId, brunchId]);
  assert.equal(dados.get(trilhaRef).notaId, 'trilha-ja-autorizada');
  assert.equal(dados.get(brunchRef).doc.payload.pagamentos[0].cartao.autorizacao, 'E0000000000000000000000000000123');
  assert.equal(dados.get(key).brunchPendente, undefined);
  assert.deepEqual(dados.get(key).operacoes, [trilhaId, brunchId]);
  assert.deepEqual(dados.get(brunchRef).doc.payload.itens.map(({ quantidade, valor_unitario }) => ({ quantidade, valor_unitario })), [
    { quantidade: 1, valor_unitario: '122.35' }, { quantidade: 1, valor_unitario: '51.33' },
  ]);

  dados.delete(brunchRef);
  disparos.length = 0;
  meio = 'CREDIT_CARD';
  const antiga = dados.get(`reservas/${id}`);
  const pagaCartao = { ...antiga, atividade: 'Brunch Gastronômico', valor: 260, pacoteIds: ['brunch'],
    gruposParticipacao: [{ tipo: 'pacote', refId: 'brunch', pacoteIds: ['brunch'], participantes: 2, participantesPorTipo: { adulto: 2 } }] };
  const chaveAgenda = chaveAgendaFiscal(pagaCartao);
  dados.set(`reservas/${id}`, pagaCartao);
  dados.set(key, { pagamentoId: 'pay_exemplo', estado: 'pendencia', pendencia: 'vinculo', agendaChave: chaveAgenda,
    motivo: 'Pagamento confirmado. A nota do brunch aguarda o CNPJ da instituição de pagamento e o código de autorização da transação no Asaas.' });
  await Promise.all([prepararReserva(id, chaveAgenda), prepararReserva(id, chaveAgenda)]);
  assert.deepEqual(disparos, [brunchId]);
  assert.deepEqual(dados.get(brunchRef).doc.payload.pagamentos[0].cartao, { integracao: 1, cnpj_credenciadora: '19540550000121', autorizacao: 'pay_exemplo' });
  assert.deepEqual(dados.get(brunchRef).doc.payload.itens.map(({ quantidade, valor_unitario, valor_total }) => ({ quantidade, valor_unitario, valor_total })), [
    { quantidade: 2, valor_unitario: '130.00', valor_total: '260.00' },
  ]);
  assert.equal(dados.get(trilhaRef).notaId, 'trilha-ja-autorizada');
});
