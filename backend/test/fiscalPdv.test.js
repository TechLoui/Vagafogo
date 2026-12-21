const test = require('node:test');
const assert = require('node:assert/strict');
const { FieldValue } = require('firebase-admin/firestore');
const { configInicial } = require('../dist/services/fiscalDocument');
const { prepararPdv, processarPixPdv, registrarVendaPdv } = require('../dist/services/fiscalPdv');
const firebase = require('../dist/services/firebaseAdmin');
const workflow = require('../dist/services/fiscalWorkflow');
const { randomUUID } = require('node:crypto');

const config = { brunch: { ...configInicial.brunch, aprovada: true }, trilha: { ...configInicial.trilha, aprovada: true } };
const itens = [
  { codigo: 'BRUNCH', descricao: 'Brunch Adulto', perfil: 'brunch', centavos: 13000, unidade: 'UN', ativo: true, versao: 0 },
  { codigo: 'TRILHA', descricao: 'Trilha Adulto', perfil: 'trilha', centavos: 4000, unidade: 'UN', ativo: true, versao: 0 },
];
const carrinho = itens.map(({ codigo, centavos, versao, perfil }) => ({ codigo, centavos, versao, perfil, quantidade: codigo === 'BRUNCH' ? 2 : 1 }));
const cliente = { nome: 'Consumidor Teste', documento: '52998224725' };

test('compra de balcão tem um total, documentos separados e CPF omitido da nota quando opcional', () => {
  const venda = prepararPdv({ meio: 'pix', itens: carrinho, cliente }, itens, config);
  assert.equal(venda.centavos, 30000);
  const [servico, brunch] = venda.documentos;
  assert.equal(servico.modelo, 'nfse');
  assert.equal(servico.payload.valor, '40.00');
  assert.equal(servico.payload.tomador_tipo, 'nao_identificado');
  assert.equal(brunch.modelo, 'nfce');
  assert.equal(brunch.payload.destinatario, undefined);
  assert.equal(brunch.payload.itens[0].quantidade, 2);
  assert.equal(brunch.payload.itens[0].valor_unitario, '130.00');
  assert.deepEqual(brunch.payload.pagamentos, [{ forma: 'pix', valor: '260.00' }]);
  assert.throws(() => prepararPdv({ meio: 'pix', itens: carrinho }, itens, config), /CPF ou CNPJ/);
  assert.throws(() => prepararPdv({ meio: 'dinheiro', itens: [{ ...carrinho[0], centavos: 1 }] }, itens, config), /catálogo mudou/);
  assert.throws(() => prepararPdv({ meio: 'dinheiro', itens: [{ ...carrinho[0], perfil: 'trilha' }] }, itens, config), /catálogo mudou/);
  const dinheiro = prepararPdv({ meio: 'dinheiro', itens: carrinho }, itens, config);
  assert.equal(dinheiro.documentos[1].payload.pagamentos[0].forma, 'dinheiro');
});

function bancoFixture(data) {
  const snapshot = ref => ({ id: ref.id, exists: data.has(ref.path), data: () => data.get(ref.path),
    get: key => data.get(ref.path)?.[key] });
  let fila = Promise.resolve();
  return {
    collection(nome) {
      return { doc(id) { const ref = { id, path: `${nome}/${id}` }; return { ...ref, get: async () => snapshot(ref) }; },
        select() { return { get: async () => ({ docs: [] }) }; } };
    },
    runTransaction(fn) {
      const result = fila.then(() => fn({ get: async ref => snapshot(ref),
        create(ref, value) { assert.equal(data.has(ref.path), false); data.set(ref.path, value); },
        update(ref, value) {
          const next = { ...data.get(ref.path) };
          for (const [key, val] of Object.entries(value)) {
            if (val instanceof FieldValue && val.isEqual(FieldValue.delete())) delete next[key];
            else next[key] = val;
          }
          data.set(ref.path, next);
        },
      }));
      fila = result.catch(() => undefined);
      return result;
    },
  };
}

test('retorno do Pix consulta a cobrança original, preserva a parcela fiscal e ignora notificações repetidas', async t => {
  const id = randomUUID(), path = `_fiscal_pdv_vendas/${id}`;
  const { documentos, centavos } = prepararPdv({ meio: 'pix', itens: carrinho, cliente }, itens, config);
  const data = new Map([[path, { uid: 'teste', centavos, documentos, estado: 'aguardando_pix', meio: 'pix', criadoEm: Date.now(),
    operacoes: [], pagamentoId: 'pay_pdv', proxima: Date.now() }]]);
  const db = bancoFixture(data);
  const enviados = [];
  t.mock.method(firebase, 'obterFirestoreAdmin', () => db);
  t.mock.method(workflow, 'processarOperacaoFiscal', async operacao => enviados.push(operacao));
  const antes = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'teste';
  t.after(() => { if (antes === undefined) delete process.env.ASAAS_API_KEY; else process.env.ASAAS_API_KEY = antes; });
  let status = 'PENDING', totalAsaas = 300, comprovante = false;
  const autorizacao = 'E0000000000000000000000000000123';
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.method, undefined);
    if (url.endsWith('/billingInfo')) return Response.json(comprovante ? { pix: { endToEndIdentifier: autorizacao } } : {});
    assert.ok(url.endsWith('/payments/pay_pdv'));
    return Response.json({ id: 'pay_pdv', externalReference: `PDV-${id}`, value: totalAsaas, billingType: 'PIX', status });
  });
  await processarPixPdv(id, 'pay_pdv');
  assert.deepEqual(enviados, []);
  status = 'RECEIVED'; totalAsaas = 299;
  await processarPixPdv(id, 'pay_pdv');
  assert.deepEqual(enviados, []);
  totalAsaas = 300;
  await Promise.all([processarPixPdv(id, 'pay_pdv'), processarPixPdv(id, 'pay_pdv')]);
  assert.equal(enviados.length, 1);
  assert.equal(data.get(path).fiscalPendente, true);
  comprovante = true;
  await Promise.all([processarPixPdv(id, 'pay_pdv'), processarPixPdv(id, 'pay_pdv')]);
  assert.equal(enviados.length, 2);
  assert.equal(data.get(path).fiscalPendente, false);
  const nota = data.get(`_fiscal_operacoes/${enviados[1]}`);
  assert.equal(nota.centavos, 26000);
  assert.deepEqual(nota.doc.payload.pagamentos[0], { forma: 'pix', valor: '260.00',
    cartao: { integracao: 1, cnpj_credenciadora: '19540550000121', autorizacao } });
});

test('recebimento em dinheiro enfileira uma nota por modelo em uma transação idempotente', async t => {
  const data = new Map([['_fiscal_config/catalogo', { itens }], ['_fiscal_config/regras', config]]);
  t.mock.method(firebase, 'obterFirestoreAdmin', () => banco);
  const banco = bancoFixture(data), disparos = [];
  t.mock.method(workflow, 'processarOperacaoFiscal', async id => disparos.push(id));
  t.mock.method(workflow, 'prontidaoDocumento', async modelo => modelo === 'nfce' ? 5 : undefined);
  const input = { id: randomUUID(), meio: 'dinheiro', itens: carrinho, confirmado: true };
  await Promise.all([registrarVendaPdv(input, 'u'), registrarVendaPdv(input, 'u')]);
  assert.equal(disparos.length, 2);
  assert.equal(data.get(`_fiscal_pdv_vendas/${input.id}`).estado, 'pago');
  await assert.rejects(registrarVendaPdv({ ...input, itens: [carrinho[0]] }, 'u'), /referência já foi usada/);
});

test('retorno inconclusivo ao criar Pix recupera a cobrança pela referência sem criar outra', async t => {
  const id = randomUUID(), path = `_fiscal_pdv_vendas/${id}`;
  const { documentos, centavos } = prepararPdv({ meio: 'pix', itens: carrinho, cliente }, itens, config);
  const data = new Map([[path, { uid: 'teste', centavos, documentos, estado: 'criando_pix', meio: 'pix', criadoEm: Date.now(),
    operacoes: [], proxima: Date.now(), cliente }]]);
  const banco = bancoFixture(data);
  t.mock.method(firebase, 'obterFirestoreAdmin', () => banco);
  const antes = process.env.ASAAS_API_KEY;
  process.env.ASAAS_API_KEY = 'teste';
  t.after(() => { if (antes === undefined) delete process.env.ASAAS_API_KEY; else process.env.ASAAS_API_KEY = antes; });
  let cadastrado = false, posts = 0;
  t.mock.method(global, 'fetch', async (url, options) => {
    if (url.includes('/customers?')) return Response.json({ data: [{ id: 'cus_teste', cpfCnpj: cliente.documento }] });
    if (url.includes('/payments?')) return Response.json({ data: cadastrado ? [{ id: 'pay_unico', externalReference: `PDV-${id}`,
      value: 300, billingType: 'PIX', status: 'PENDING' }] : [] });
    assert.equal(options.method, 'POST');
    assert.ok(url.endsWith('/payments'));
    const cobranca = JSON.parse(options.body);
    assert.equal(cobranca.externalReference, `PDV-${id}`);
    assert.equal(cobranca.value, 300);
    posts++;
    cadastrado = true;
    throw new TypeError('sem resposta após a criação');
  });
  await assert.rejects(processarPixPdv(id), /não confirmou a criação/);
  data.set(path, { ...data.get(path), proxima: Date.now() });
  await processarPixPdv(id);
  assert.equal(posts, 1);
  assert.equal(data.get(path).pagamentoId, 'pay_unico');
  assert.equal(data.get(path).estado, 'aguardando_pix');
  assert.equal(data.get(path).cliente, undefined);
});
