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
      return { doc(id) { const ref = { id, path: `${nome}/${id}` }; return { ...ref, get: async () => snapshot(ref),
        create: async value => { assert.equal(data.has(ref.path), false); data.set(ref.path, value); } }; },
        select() { return { get: async () => ({ docs: [] }) }; } };
    },
    runTransaction(fn) {
      const result = fila.then(() => fn({ get: async ref => snapshot(ref),
        create(ref, value) { assert.equal(data.has(ref.path), false); data.set(ref.path, value); },
        set(ref, value) { data.set(ref.path, value); },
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
  const data = new Map([['_fiscal_config/catalogo', { itens }], ['_fiscal_config/regras', config],
    [path, { uid: 'teste', centavos, documentos, estado: 'aguardando_pix', meio: 'pix', criadoEm: Date.now(),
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
  for (const id of enviados) assert.equal(data.get(`_fiscal_operacoes/${id}`).versao, workflow.versaoConfigFiscal(workflow.lerConfig(config)));
  const nota = data.get(`_fiscal_operacoes/${enviados[1]}`);
  assert.equal(nota.centavos, 26000);
  assert.deepEqual(nota.doc.payload.pagamentos[0], { forma: 'pix', valor: '260.00',
    cartao: { integracao: 1, cnpj_credenciadora: '19540550000121', autorizacao } });
});

function simularNotasDev(t) {
  const vars = ['NOTAS_DEV_API_KEY', 'NOTAS_DEV_EMPRESA_ID'];
  const anterior = vars.map(key => process.env[key]);
  for (const key of vars) process.env[key] = 'teste';
  t.after(() => vars.forEach((key, i) => {
    if (anterior[i] === undefined) delete process.env[key];
    else process.env[key] = anterior[i];
  }));
  const envios = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('https://notas.dev/v1/'));
    const rota = new URL(url).pathname.slice(3);
    if (rota === '/certificado') return Response.json({ certificado: { definido: true, status: 'ok' } });
    if (rota === '/saldo') return Response.json({ notas_disponiveis: 10 });
    if (rota === '/prontidao') return Response.json({ prontidao: { pronto: true } });
    if (rota === '/emitente') return Response.json({ emitente: { ie: 'teste', uf: 'GO', crt: 1, csc_definido: true,
      tipos_disponiveis: ['nfce'], series: [{ modelo: 'nfce', ambiente: 'producao', serie: 5, proximo: 1 }] } });
    if (rota === '/nfce/validar') return Response.json({ valido: true });
    assert.ok(['/notas', '/nfce'].includes(rota));
    assert.equal(options.method, 'POST');
    assert.ok(options.headers['Idempotency-Key']);
    envios.push({ rota, dados: JSON.parse(options.body) });
    return Response.json({ [rota === '/notas' ? 'nota' : 'documento']: { id: `teste${envios.length}`, status: 'autorizada' } });
  });
  return envios;
}

test('venda mista em dinheiro chega ao emissor com cada modelo e valor, uma vez por documento', async t => {
  const data = new Map([['_fiscal_config/catalogo', { itens }], ['_fiscal_config/regras', config]]);
  t.mock.method(firebase, 'obterFirestoreAdmin', () => banco);
  const banco = bancoFixture(data), envios = simularNotasDev(t), disparos = [];
  const processar = workflow.processarOperacaoFiscal;
  t.mock.method(workflow, 'processarOperacaoFiscal', id => {
    const execucao = processar(id);
    disparos.push(execucao);
    return execucao;
  });
  const input = { id: randomUUID(), meio: 'dinheiro', itens: carrinho, confirmado: true };
  await Promise.all([registrarVendaPdv(input, 'u'), registrarVendaPdv(input, 'u')]);
  const notas = await Promise.all(disparos);
  assert.deepEqual(notas.map(nota => [nota.modelo, nota.estado, nota.centavos]), [
    ['nfse', 'autorizada', 4000], ['nfce', 'autorizada', 26000],
  ]);
  assert.deepEqual(envios.map(nota => nota.rota).sort(), ['/nfce', '/notas']);
  assert.equal(envios.find(nota => nota.rota === '/nfce').dados.itens[0].quantidade, 2);
  assert.equal(data.get(`_fiscal_pdv_vendas/${input.id}`).estado, 'pago');
  await assert.rejects(registrarVendaPdv({ ...input, itens: [carrinho[0]] }, 'u'), /referência já foi usada/);
});

test('a revisão de uma falha do Caixa mantém a venda, o modelo, o valor e o identificador da operação', async t => {
  const id = randomUUID();
  const data = new Map([['_fiscal_config/catalogo', { itens }], ['_fiscal_config/regras', config]]);
  const banco = bancoFixture(data);
  t.mock.method(firebase, 'obterFirestoreAdmin', () => banco);
  t.mock.method(workflow, 'processarOperacaoFiscal', async () => undefined);
  const envios = simularNotasDev(t);
  await registrarVendaPdv({ id, meio: 'dinheiro', itens: carrinho, confirmado: true }, 'u');
  const path = `_fiscal_pdv_vendas/${id}`;
  const venda = data.get(path);
  const opPath = `_fiscal_operacoes/${venda.operacoes[0]}`;
  const { doc, ...operacao } = data.get(opPath);
  data.set(opPath, { ...operacao, estado: 'falhou' });
  const original = { ambiente: 'producao', modelo: 'nfse', centavos: 4000, tomadorNaoIdentificado: true,
    descricao: doc.payload.discriminacao, referenciaVenda: operacao.referenciaVenda.toUpperCase(), vendaAvulsaConferida: true };
  await assert.rejects(workflow.criarPrevia({ ...original, centavos: 4100 }, 'u'), /modelo e o valor/);
  const previa = await workflow.criarPrevia(original, 'u');
  const confirmadas = await Promise.all([workflow.confirmarPrevia(previa.token, 'u'), workflow.confirmarPrevia(previa.token, 'u')]);
  assert.deepEqual(confirmadas, [venda.operacoes[0], venda.operacoes[0]]);
  assert.equal(data.get(path), venda);
  assert.equal(data.get(opPath).estado, 'pronto');
  assert.equal(envios.length, 0);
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
