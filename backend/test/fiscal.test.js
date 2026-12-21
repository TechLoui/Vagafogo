const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { fiscalRouter, consultarNotasDev } = require('../dist/server/fiscal');
const { configInicial, documentoValido, montarDocumento, lerPreferencias } = require('../dist/services/fiscalDocument');
const { lerCatalogoCPlug } = require('../dist/services/fiscalCatalogo');
const { FieldValue } = require('firebase-admin/firestore');
const firebaseAdmin = require('../dist/services/firebaseAdmin');
const { criarPrevia, confirmarPrevia, processarOperacaoFiscal, criarPreviaCaixaTeste, confirmarCaixaTeste, consultarCaixaTeste } = require('../dist/services/fiscalWorkflow');
const { normalizarRascunho, conferirVersaoRascunho } = require('../dist/services/fiscalDrafts');

test('rotas fiscais negam acesso sem autenticação, inclusive documentos', async () => {
  const app = express(); app.use('/crm/fiscal', fiscalRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  try {
    for (const [method, path] of [
      ...['status', 'acesso', 'acessos', 'rascunhos', 'notas', 'saldo', 'prontidao', 'notas/zip?ids=12', 'notas/1/xml', 'emissao/catalogo', 'emissao/documentos/nfce/1/pdf'].map(path => ['GET', path]),
      ['POST','emissao/previa'], ['POST','emissao/confirmar'], ['PUT','emissao/configuracao'], ['PUT','emissao/catalogo'], ['POST','emissao/pedidos/manual-123/verificar'],
      ['GET', 'emissao/caixa-teste/exemplo'], ['POST', 'emissao/caixa-teste/previa'], ['POST', 'emissao/caixa-teste/confirmar'],
      ['GET', 'emissao/resumo?dias=7'],
      ['GET', 'emissao/resumo/operacoes?dias=7&grupo=revisar'],
    ]) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/crm/fiscal/${path}`, { method });
      assert.equal(response.status, 401, path);
      assert.equal((await response.json()).code, 'AUTH_REQUIRED');
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
});

test('resumo fiscal agrega o período de Brasília e omite homologação e dados privados', async t => {
  const { consultarResumoFiscal } = require('../dist/services/fiscalWorkflow');
  const agora = Date.parse('2026-12-19T15:00:00Z');
  const docs = [
    { criadoEm: Date.parse('2026-12-19T02:59:59Z'), ambiente: 'producao', estado: 'autorizada', modelo: 'nfce', centavos: 12000 },
    { criadoEm: Date.parse('2026-12-19T03:00:00Z'), ambiente: 'producao', estado: 'autorizada', modelo: 'nfse', centavos: 4000 },
    { criadoEm: agora, ambiente: 'producao', estado: 'pendente', modelo: 'nfse', centavos: 9900 },
    { criadoEm: agora, ambiente: 'producao', estado: 'rejeitada', modelo: 'nfce', centavos: 9000, notaId: 'privado' },
    { criadoEm: agora, ambiente: 'homologacao', estado: 'autorizada', modelo: 'nfe', centavos: 8900 },
  ];
  const query = {
    where(campo, operador, inicio) { assert.deepEqual([campo, operador, inicio], ['criadoEm', '>=', Date.parse('2026-12-13T03:00:00Z')]); return this; },
    orderBy() { return this; }, select(...campos) { assert.ok(!campos.includes('notaId')); return this; }, limit() { return this; },
    async get() { return { size: docs.length, docs: docs.map(data => ({ data: () => data })) }; },
  };
  t.mock.method(firebaseAdmin, 'obterFirestoreAdmin', () => ({ collection: () => query }));
  const resumo = await consultarResumoFiscal(7, agora);
  assert.equal(resumo.serie.length, 7);
  assert.deepEqual(resumo.serie.at(-2), { data: '2026-12-18', autorizadas: 1, emProcessamento: 0, revisar: 0 });
  assert.deepEqual(resumo.serie.at(-1), { data: '2026-12-19', autorizadas: 1, emProcessamento: 1, revisar: 1 });
  assert.deepEqual(resumo.modelos, { nfce: 1, nfe: 0, nfse: 1 });
  assert.equal(resumo.centavosAutorizados, 16000);
  assert.doesNotMatch(JSON.stringify(resumo), /privado/);
});

test('detalhes do resumo mantêm os totais do período e identificam apenas o reenvio agendado da reserva paga', async t => {
  const { listarOperacoesResumoFiscal } = require('../dist/services/fiscalWorkflow');
  const agora = Date.parse('2026-12-19T15:00:00Z');
  const agendadaPara = Date.parse('2026-12-22T14:00:00Z');
  const registro = { criadoEm: agora, ambiente: 'producao', modelo: 'nfce', centavos: 17368, doc: 'dados privados' };
  const reservado = { ...registro, estado: 'rejeitada', motivo: 'Rejeição 717', reservaId: 'reserva', pagamentoId: 'pagamento-privado' };
  const docs = [
    { ...reservado, id: 'notificada' },
    { ...reservado, id: 'nao-agendada' },
    { ...reservado, id: 'testada', ambiente: 'homologacao' },
    ...Array.from({ length: 17 }, (_, i) => ({ ...registro, id: `autorizada-${i}`, estado: 'autorizada' })),
  ].map(data => ({ id: data.id, data: () => data, get: campo => data[campo] }));
  const query = {
    where() { return this; }, orderBy() { return this; }, limit() { return this; },
    select(...campos) { assert.ok(!campos.includes('doc')); return this; },
    async get() { return { size: docs.length, docs }; },
  };
  let status = 'pago';
  t.mock.method(firebaseAdmin, 'obterFirestoreAdmin', () => ({
    collection: nome => nome === '_fiscal_operacoes' ? query : { doc: id => `${nome}/${id}` },
    async getAll(fila, reserva) {
      assert.deepEqual([fila, reserva], ['_fiscal_reservas/reserva', 'reservas/reserva']);
      return [{ data: () => ({ estado: 'programada', agendadaPara, pagamentoId: 'pagamento-privado', operacoes: ['notificada'] }) },
        { get: () => status }];
    },
  }));
  const pendencias = await listarOperacoesResumoFiscal(7, 'revisar', 0, agora);
  assert.equal(pendencias.total, 2);
  assert.deepEqual(pendencias.operacoes.map(op => op.reenvioAgendadoPara), [agendadaPara, undefined]);
  assert.doesNotMatch(JSON.stringify(pendencias), /privado/);
  status = 'cancelado';
  const cancelada = await listarOperacoesResumoFiscal(7, 'revisar', 0, agora);
  assert.ok(cancelada.operacoes.every(op => op.reenvioAgendadoPara === undefined));
  const autorizadas = await listarOperacoesResumoFiscal(7, 'autorizadas', 1, agora);
  assert.equal(autorizadas.total, 17);
  assert.equal(autorizadas.centavos, 17 * 17368);
  assert.equal(autorizadas.operacoes.length, 2);
});

const trib = { ncm: '21069090', cfop: '5101', csosn: '102', origem: '0', pis: '99', cofins: '99', cest: '' };
const cfg = { trilha: { ...configInicial.trilha, aprovada: true }, brunch: { ...trib, aprovada: true } };
const item = { ...trib, codigo: 'TESTE-1', descricao: 'Produto de teste', quantidade: 3, centavos: 1887 };
const fonte = { modelo: 'nfce', ambiente: 'producao', pagamento: 'dinheiro', classificacaoConferida: true, itens: [item] };

test('rascunho preserva somente dados operacionais e rejeita versão antiga', () => {
  const base = { perfil: 'brunch', modelo: 'nfce', ambiente: 'producao', referenciaVenda: 'cx-42', pagamento: 'pix',
    linhas: [{ ...item, quantidade: '3', preco: '18,87' }], nome: 'Cliente de teste', documento: 'cpf-fixture', vinculo: { autorizacao: 'autorizacao-fixture' } };
  const saved = normalizarRascunho(base);
  assert.equal(saved.centavos, 5661);
  assert.equal(saved.dados.referenciaVenda, 'CX-42');
  for (const field of ['nome', 'documento', 'vinculo']) assert.equal(saved.dados[field], undefined);
  assert.throws(() => normalizarRascunho({ ...base, referenciaVenda: '4111-1111-1111-1111' }), /Remova números de cartão/);
  assert.throws(() => conferirVersaoRascunho({ versao: 2 }, 1), /O rascunho mudou/);
  assert.doesNotThrow(() => conferirVersaoRascunho({ versao: 2 }, 2));
  assert.equal(saved.dados.linhas[0].perfil, 'brunch');
  const mixed = normalizarRascunho({ ...base, linhas: [...base.linhas, { ...base.linhas[0], perfil: 'balcao' }] });
  assert.deepEqual(mixed.dados.linhas.map(line => line.perfil), ['brunch', 'balcao']);
});

test('contador autorizado consulta a área fiscal mas não gerencia acessos', async () => {
  const before = { db: firebaseAdmin.obterFirestoreAdmin, auth: firebaseAdmin.obterAuthAdmin };
  const email = 'contabilidade@example.test';
  let active = true, role = 'contador';
  const app = express(); app.use('/crm/fiscal', fiscalRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const url = `http://127.0.0.1:${server.address().port}/crm/fiscal/`;
  try {
    firebaseAdmin.obterAuthAdmin = () => ({ verifyIdToken: async () => ({ uid: 'uid-fiscal', email, email_verified: true }) });
    firebaseAdmin.obterFirestoreAdmin = () => ({ collection: name => ({ doc: uid => ({ get: async () => ({ data: () => {
      assert.equal(name, '_fiscal_acessos'); assert.equal(uid, 'uid-fiscal');
      return { active, email, verifyEmail: true, role };
    } }) }) }) });
    const headers = { Authorization: 'Bearer test-fiscal' };
    assert.deepEqual(await (await fetch(url + 'acesso', { headers })).json(), { uid: 'uid-fiscal', role: 'contador' });
    assert.equal((await fetch(url + 'acessos', { headers })).status, 403);
    role = 'admin_fiscal';
    assert.deepEqual(await (await fetch(url + 'acesso', { headers })).json(), { uid: 'uid-fiscal', role: 'admin_fiscal' });
    active = false;
    assert.equal((await fetch(url + 'acesso', { headers })).status, 403);
  } finally {
    firebaseAdmin.obterAuthAdmin = before.auth; firebaseAdmin.obterFirestoreAdmin = before.db;
    await new Promise(resolve => server.close(resolve));
  }
});

test('exportação ZIP do histórico valida a seleção e usa a empresa fiscal da integração', async () => {
  const before = { db: firebaseAdmin.obterFirestoreAdmin, auth: firebaseAdmin.obterAuthAdmin, fetch: global.fetch,
    key: process.env.NOTAS_DEV_API_KEY, empresa: process.env.NOTAS_DEV_EMPRESA_ID };
  const app = express(); app.use('/crm/fiscal', fiscalRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}/crm/fiscal/notas/zip?ids=`;
  const email = 'contabilidade@example.test';
  try {
    firebaseAdmin.obterAuthAdmin = () => ({ verifyIdToken: async () => ({ uid: 'uid-fiscal', email, email_verified: true }) });
    firebaseAdmin.obterFirestoreAdmin = () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({ active: true, email, role: 'contador' }) }) }) }) });
    process.env.NOTAS_DEV_API_KEY = 'nmcp_fixture'; process.env.NOTAS_DEV_EMPRESA_ID = 'empresa-fixture';
    const browserFetch = global.fetch;
    const calls = [];
    global.fetch = async (url, options) => {
      assert.equal(new URL(url).host, 'notas.dev');
      assert.equal(new URL(url).pathname, '/v1/notas/zip');
      assert.equal(new URL(url).searchParams.get('formato'), 'ambos');
      assert.equal(options.headers['X-Empresa-Id'], 'empresa-fixture');
      calls.push(new URL(url).searchParams.get('ids'));
      return new Response('PK-fixture', { headers: { 'Content-Type': 'application/zip' } });
    };
    const headers = { Authorization: 'Bearer fixture' };
    assert.equal((await browserFetch(`${base}emissao`, { headers })).status, 400);
    assert.equal(calls.length, 0);
    const result = await browserFetch(`${base}12,12,17`, { headers });
    assert.equal(result.status, 200);
    assert.equal(result.headers.get('content-type'), 'application/zip');
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(await result.text(), 'PK-fixture');
    assert.deepEqual(calls, ['12,17']);
  } finally {
    firebaseAdmin.obterFirestoreAdmin = before.db; firebaseAdmin.obterAuthAdmin = before.auth; global.fetch = before.fetch;
    for (const [name, value] of [['NOTAS_DEV_API_KEY', before.key], ['NOTAS_DEV_EMPRESA_ID', before.empresa]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
    await new Promise(resolve => server.close(resolve));
  }
});
test('NFC-e de balcão calcula valores em centavos e omite destinatário anônimo', () => {
  const nota = montarDocumento(fonte, cfg);
  assert.equal(nota.centavos, 5661);
  assert.equal(nota.payload.presenca, 1);
  assert.equal(nota.payload.destinatario, undefined);
  assert.equal(nota.payload.itens[0].valor_total, '56.61');
  assert.deepEqual(nota.payload.pagamentos, [{ forma: 'dinheiro', valor: '56.61' }]);
  assert.throws(() => montarDocumento({ ...fonte, itens: [{ ...item, centavos: 1000000 }] }, cfg), /endereço completo/);
  assert.throws(() => montarDocumento({ ...fonte, classificacaoConferida: false }, cfg), /classificação fiscal/);
});
test('NF-e exige identificação e endereço; pagamento eletrônico usa só vínculo fiscal', () => {
  assert.equal(documentoValido('52998224725'), true);
  assert.equal(documentoValido('52998224720'), false);
  const nf = { ...fonte, modelo: 'nfe', documento: '52998224725', nome: 'Comprador Teste', pagamento: 'pix',
    endereco: { logradouro: 'Rua Teste', numero: '25', bairro: 'Centro', municipio: 'Pirenópolis', codigo_municipio: '5217302', uf: 'GO', cep: '72980000' } };
  assert.throws(() => montarDocumento(nf, cfg), /código de autorização/);
  assert.throws(() => montarDocumento({ ...nf, vinculo: { cnpj: '11222333000181', autorizacao: '4111111111111111' } }, cfg), /número de cartão/);
  const doc = montarDocumento({ ...nf, vinculo: { cnpj: '11222333000181', autorizacao: 'PIX-TESTE-12', integrado: true, numeroCartao: 'inaceitavel' } }, cfg);
  assert.deepEqual(doc.payload.pagamentos[0].cartao, { integracao: 1, cnpj_credenciadora: '11222333000181', autorizacao: 'PIX-TESTE-12' });
  assert.equal(doc.payload.destinatario.endereco.codigo_municipio, '5217302');
  assert.throws(() => montarDocumento({ ...nf, endereco: {} }, cfg), /endereço fiscal/);
  assert.throws(() => montarDocumento({ ...fonte, documento: '11222333000181' }, cfg), /modelo 55/);
});
test('trilha usa códigos de serviço e brunch nunca herda os códigos divergentes do CSV', () => {
  const base = { ...fonte, itens: [{ ...item, perfil: 'brunch', ncm: '19042000', cfop: '5102', quantidade: 1 }] };
  assert.throws(() => montarDocumento(base, configInicial), /Aprove a configuração fiscal do brunch/);
  const nota = montarDocumento(base, cfg);
  assert.equal(nota.payload.itens[0].ncm, '21069090');
  assert.equal(nota.payload.itens[0].cfop, '5101');
  const nfse = montarDocumento({ modelo: 'nfse', ambiente: 'homologacao', documento: '52998224725',
    nome: 'Comprador Teste', centavos: 4000, descricao: 'Visitação' }, configInicial);
  assert.equal(nfse.payload.ambiente, 'homologacao');
  assert.deepEqual(nfse.payload.configuracao, { codigo_servico: '09.02.02', codigo_cnae: '7990200', codigo_nbs: '118053200' });
  assert.throws(() => lerPreferencias({ ...cfg, brunch: { ...cfg.brunch, cofins: '' } }), /PIS\/COFINS/);
});

test('uma NFC-e reúne brunch e produtos com tributação por item em pagamento único', () => {
  const brunch = { ...item, perfil: 'brunch', descricao: 'Brunch', centavos: 12000, quantidade: 1 };
  const agua = { ...item, perfil: 'balcao', descricao: 'Água', ncm: '22011000', cfop: '5405', cest: '0300100',
    csosn: '500', pis: '04', cofins: '04', centavos: 650, quantidade: 2 };
  const geleia = { ...item, perfil: 'balcao', descricao: 'Geleia', ncm: '20079910', cfop: '5102', centavos: 2400, quantidade: 1 };
  const venda = { ...fonte, perfil: 'balcao', itens: [brunch, agua, geleia] };
  const nota = montarDocumento(venda, cfg);
  assert.equal(nota.centavos, 15700);
  assert.deepEqual(nota.payload.pagamentos, [{ forma: 'dinheiro', valor: '157.00' }]);
  assert.deepEqual(nota.payload.itens.map(i => [i.cfop, i.icms.CSOSN, i.pis.CST, i.cofins.CST, i.cest]), [
    ['5101', '102', '99', '99', undefined], ['5405', '500', '04', '04', '0300100'], ['5102', '102', '99', '99', undefined],
  ]);
  assert.throws(() => montarDocumento({ ...venda, itens: [{ ...agua, cest: '' }] }, cfg), /CEST/);
  assert.throws(() => montarDocumento({ ...venda, itens: [{ ...agua, cfop: '5102' }] }, cfg), /CFOP/);
  assert.throws(() => montarDocumento(venda, configInicial), /configuração fiscal do brunch/);
  assert.throws(() => montarDocumento({ ...venda, itens: [{ ...item, perfil: 'trilha' }] }, cfg), /NFS-e/);
});

test('NFS-e da trilha omite dados do tomador somente com escolha explícita', () => {
  const base = { modelo: 'nfse', ambiente: 'producao', descricao: 'Visitação', centavos: 4000 };
  assert.throws(() => montarDocumento(base, cfg), /sem identificação/);
  const anonima = { ...base, tomadorNaoIdentificado: true };
  const { payload } = montarDocumento(anonima, cfg);
  assert.equal(payload.tomador_tipo, 'nao_identificado');
  assert.ok(!Object.hasOwn(payload, 'tomador_doc') && !Object.hasOwn(payload, 'tomador_razao'));
  const semRetencao = lerPreferencias({ ...cfg, trilha: { ...cfg.trilha, semRetencao: true } });
  assert.equal(montarDocumento(anonima, semRetencao).payload.configuracao.iss_retido, false);
  assert.equal(payload.configuracao.iss_retido, undefined);
  assert.throws(() => montarDocumento({ ...anonima, nome: 'Comprador Teste' }, cfg), /Retire os dados/);
  assert.throws(() => montarDocumento({ ...anonima, itens: [item] }, cfg), /mercadorias separada/);
  assert.throws(() => montarDocumento(anonima, configInicial), /configuração fiscal de trilha/);
});

test('lê CSV de catálogo com cabeçalhos repetidos, valor com vírgula e descrição cotada', () => {
  const campos = Array(44).fill('Outro');
  for (const [i, value] of Object.entries({ 0:'Código',1:'Nome',3:'Valor',4:'Disponível para Venda',15:'Símbolo',16:'Código',
    20:'Código',30:'Grupo Tributário ICMS',33:'Grupo Tributário PIS',35:'Grupo Tributário COFINS' })) campos[i] = value;
  const row = Array(44).fill('');
  for (const [i, value] of Object.entries({ 0:'123',1:'"Geleia ""Especial"", vidro"',3:'"12,90"',4:'Sim',15:'Un',
    16:'20079910',18:'0',20:'5102',30:'102',33:'99',35:'99' })) row[i] = value;
  const csv = `\uFEFF${campos.join(',')}\r\n${row.join(',')}\r\n`;
  const [produto] = lerCatalogoCPlug(csv);
  assert.equal(produto.descricao, 'Geleia "Especial", vidro'); assert.equal(produto.centavos, 1290);
  assert.equal(produto.ncm, '20079910'); assert.equal(produto.perfil, 'balcao');
  assert.throws(() => lerCatalogoCPlug('coluna,errada\n1,2'), /layout/);
});

test('importa a planilha corrigida do CPlug e arquiva serviços fora da trilha', () => {
  const csv = '\uFEFFCódigo;Nome;Valor;Código Categoria;Categoria;NCM;CFOP;CEST;CSOSN;Origem;CST PIS/COFINS;Serviço\r\n'
    + '10;Brunch Infantil;50,00;8;Brunch;21069090;5102;;102;0;99;Não\r\n'
    + '485;"Pão de Queijo; Rosbife";45,00;9;Porções;19059090;5102;;102;0;99;Não\r\n'
    + '25;Água Com Gás;7,00;10;Bebidas;22011000;5405;03.005.00;500;0;04;Não\r\n'
    + '245;Trilha Adulto;40,00;12;Trilha e Aventura;;;;;;;Sim\r\n'
    + '230;Tirolesa;60,00;12;Trilha e Aventura;;;;;;;Sim\r\n';
  const itens = new Map(lerCatalogoCPlug(csv).map(item => [item.codigo, item]));
  assert.equal(itens.size, 5);
  assert.equal(itens.get('10').perfil, 'brunch');
  assert.equal(itens.get('485').descricao, 'Pão de Queijo; Rosbife');
  assert.equal(itens.get('485').centavos, 4500);
  assert.equal(itens.get('25').cest, '0300500');
  assert.equal(itens.get('25').cofins, '04');
  assert.equal(itens.get('245').perfil, 'trilha');
  assert.notEqual(itens.get('245').ativo, false);
  assert.equal(itens.get('230').ativo, false);
});

test('proxy mantém segredo no servidor, isola empresa e recusa redirecionamento', async () => {
  const originalFetch = global.fetch;
  const oldKey = process.env.NOTAS_DEV_API_KEY, oldEmpresa = process.env.NOTAS_DEV_EMPRESA_ID;
  try {
    delete process.env.NOTAS_DEV_API_KEY;
    await assert.rejects(() => consultarNotasDev('/saldo'), /NOTAS_DEV_NOT_CONFIGURED/);
    process.env.NOTAS_DEV_API_KEY = 'nmcp_test_fixture'; process.env.NOTAS_DEV_EMPRESA_ID = 'empresa-fixture';
    global.fetch = async (url, options) => {
      assert.equal(url, 'https://notas.dev/v1/saldo');
      assert.equal(options.headers.Authorization, 'Bearer nmcp_test_fixture');
      assert.equal(options.headers['X-Empresa-Id'], 'empresa-fixture');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal);
      return new Response('{}');
    };
    assert.equal((await consultarNotasDev('/saldo')).status, 200);
  } finally {
    global.fetch = originalFetch;
    if (oldKey === undefined) delete process.env.NOTAS_DEV_API_KEY; else process.env.NOTAS_DEV_API_KEY = oldKey;
    if (oldEmpresa === undefined) delete process.env.NOTAS_DEV_EMPRESA_ID; else process.env.NOTAS_DEV_EMPRESA_ID = oldEmpresa;
  }
});

test('duas confirmações da mesma venda geram um envio, e retorno incerto reusa a chave e o documento', async () => {
  const state = new Map();
  const snapshot = id => ({ id: id.split('/').at(-1), data: () => state.get(id), get: key => state.get(id)?.[key] });
  const write = (id, patch) => {
    const data = { ...state.get(id) };
    for (const [k, v] of Object.entries(patch)) {
      if (v instanceof FieldValue && v.isEqual(FieldValue.delete())) delete data[k]; else data[k] = v;
    }
    state.set(id, data);
  };
  let lock = Promise.resolve();
  const fake = {
    collection: prefix => ({ doc: id => ({
      id, key: `${prefix}/${id}`, get: async () => snapshot(`${prefix}/${id}`),
      create: async patch => state.set(`${prefix}/${id}`, patch),
    }) }),
    runTransaction: work => {
      const next = lock.then(() => work({
        get: async ref => snapshot(ref.key),
        set: (ref, data) => state.set(ref.key, data),
        update: (ref, patch) => write(ref.key, patch),
      }));
      lock = next.catch(() => undefined);
      return next;
    },
  };
  const before = { db: firebaseAdmin.obterFirestoreAdmin, fetch: global.fetch, key: process.env.NOTAS_DEV_API_KEY, empresa: process.env.NOTAS_DEV_EMPRESA_ID };
  const env = (k, v) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
  const sent = [];
  let semSaldo = false;
  let retornoGravado = false;
  try {
    state.set('_fiscal_config/regras', cfg);
    firebaseAdmin.obterFirestoreAdmin = () => fake;
    env('NOTAS_DEV_API_KEY', 'nmcp_fixture'); env('NOTAS_DEV_EMPRESA_ID', 'empresa-fixture');
    global.fetch = async (url, options) => {
      const path = new URL(url).pathname.split('/').at(-1);
      if (path === 'saldo') return Response.json({ notas_disponiveis: 10 });
      if (path === 'prontidao') return Response.json({ prontidao: { pronto: true } });
      if (path === 'certificado') return Response.json({ certificado: { status: 'ok', definido: true } });
      assert.equal(path, 'notas'); assert.equal(options.method, 'POST');
      sent.push({ key: options.headers['Idempotency-Key'], body: options.body });
      if (sent.length === 1) throw new Error('tempo esgotado após o envio');
      if (semSaldo) return Response.json({ error: 'saldo_insuficiente' }, { status: 402,
        headers: retornoGravado ? { 'idempotency-replayed': 'true' } : {} });
      return Response.json({ nota: { nota_id: 123, status: 'emitida' } }, { status: 201 });
    };
    const data = { modelo: 'nfse', ambiente: 'producao', nome: 'Cliente Teste', documento: '52998224725',
      centavos: 4000, descricao: 'Trilha do teste', referenciaVenda: 'CX-0042', vendaAvulsaConferida: true };
    const [a, b] = await Promise.all([criarPrevia(data, 'admin'), criarPrevia(data, 'admin')]);
    await assert.rejects(() => confirmarPrevia(a.token, 'admin', false), /administrador precisa confirmar/);
    const [um, dois] = await Promise.allSettled([confirmarPrevia(a.token, 'admin'), confirmarPrevia(b.token, 'admin')]);
    assert.equal(um.status, 'fulfilled');
    assert.equal(dois.status, 'rejected');
    assert.equal(await confirmarPrevia(a.token, 'admin'), um.value);
    await Promise.all([processarOperacaoFiscal(um.value), processarOperacaoFiscal(um.value)]);
    assert.equal(sent.length, 1);
    const operacao = `_fiscal_operacoes/${um.value}`;
    assert.equal(state.get(operacao).estado, 'incerto');
    write(operacao, { proxima: 0 });
    assert.equal((await processarOperacaoFiscal(um.value)).estado, 'autorizada');
    assert.deepEqual(sent[0], sent[1]);
    assert.equal(state.get(operacao).doc, undefined);
    await assert.rejects(() => criarPrevia(data, 'admin'), /Já existe uma operação/);

    const segundaPrevia = await criarPrevia({ ...data, referenciaVenda: 'CX-0043' }, 'admin');
    const segundaId = await confirmarPrevia(segundaPrevia.token, 'admin');
    const segundaOperacao = `_fiscal_operacoes/${segundaId}`;
    semSaldo = true;
    assert.equal((await processarOperacaoFiscal(segundaId)).estado, 'pronto');
    assert.ok(state.get(segundaOperacao).doc);
    assert.ok(state.get(segundaOperacao).proxima > Date.now());
    assert.equal(state.get(segundaOperacao).enviadoEm, undefined);
    retornoGravado = true;
    write(segundaOperacao, { proxima: 0 });
    assert.equal((await processarOperacaoFiscal(segundaId)).estado, 'pronto');
    assert.deepEqual(sent[2], sent[3]);
    semSaldo = false;
    assert.equal((await processarOperacaoFiscal(segundaId)).estado, 'autorizada');
    assert.notEqual(sent[3].key, sent[4].key);
    assert.equal(sent[3].body, sent[4].body);
  } finally {
    global.fetch = before.fetch; firebaseAdmin.obterFirestoreAdmin = before.db;
    env('NOTAS_DEV_API_KEY', before.key); env('NOTAS_DEV_EMPRESA_ID', before.empresa);
  }
});

test('caixa misto aguarda o pagamento simulado e preserva dois documentos independentes', async () => {
  const data = new Map([['_fiscal_config/regras', cfg], ['_fiscal_config/catalogo', { itens: [{ ...item, perfil: 'balcao' }] }]]);
  const snapshot = ref => ({ id: ref.id, exists: data.has(ref.key), data: () => data.get(ref.key), get: field => data.get(ref.key)?.[field] });
  const create = (ref, values) => { assert.equal(data.has(ref.key), false); data.set(ref.key, values); };
  let lock = Promise.resolve();
  const fake = {
    collection: prefix => ({ doc: id => {
      const ref = { id, key: `${prefix}/${id}` };
      return { ...ref, get: async () => snapshot(ref), create: async values => create(ref, values) };
    } }),
    getAll: async (...refs) => refs.map(snapshot),
    runTransaction: work => {
      const next = lock.then(() => work({ get: async ref => snapshot(ref), create,
        update(ref, patch) {
          const updated = { ...data.get(ref.key) };
          for (const [key, value] of Object.entries(patch)) {
            if (value instanceof FieldValue && value.isEqual(FieldValue.delete())) delete updated[key];
            else updated[key] = value;
          }
          data.set(ref.key, updated);
        } }));
      lock = next.catch(() => undefined);
      return next;
    },
  };
  const originalDb = firebaseAdmin.obterFirestoreAdmin, originalFetch = global.fetch;
  const { NOTAS_DEV_API_KEY: apiKey, NOTAS_DEV_EMPRESA_ID: empresa } = process.env;
  const transmissions = [];
  let cscHomologacao = false;
  const raw = { vendaId: 'f81d4fae-7dec-4810-a765-00a0c91e6bf6', forma: 'cartao_credito',
    itens: [{ codigo: 'ENTRADA-PDV', quantidade: 1, centavos: 5000 }, { codigo: item.codigo, quantidade: 2, centavos: 7500 }] };
  try {
    firebaseAdmin.obterFirestoreAdmin = () => fake;
    process.env.NOTAS_DEV_API_KEY = 'fixture'; process.env.NOTAS_DEV_EMPRESA_ID = 'empresa-fixture';
    global.fetch = async (url, options) => {
      const resource = new URL(url).pathname;
      if (resource.endsWith('/certificado')) return Response.json({ certificado: { definido: true, status: 'ok' } });
      if (resource.endsWith('/emitente')) return Response.json({ emitente: { ie: '123', uf: 'GO', crt: '1', csc_homologacao_definido: cscHomologacao, tipos_disponiveis: ['nfce'] } });
      if (resource.endsWith('/validar')) return Response.json({ ok: true });
      const body = JSON.parse(options.body);
      assert.equal(body.ambiente, 'homologacao');
      transmissions.push(options.headers['Idempotency-Key']);
      if (resource.endsWith('/notas')) {
        assert.equal(body.valor, '50.00');
        return Response.json({ nota: { nota_id: 812, status: 'emitida' } });
      }
      assert.equal(resource, '/v1/nfce');
      assert.equal(body.pagamentos[0].valor, '150.00');
      assert.equal(body.pagamentos[0].cartao.integracao, 1);
      assert.match(body.pagamentos[0].cartao.autorizacao, /^TESTE-/);
      return Response.json({ documento: { id: 'teste-813', status: 'rejeitada', motivo: 'Retorno simulado' } });
    };
    await assert.rejects(criarPreviaCaixaTeste({ ...raw, ambiente: 'producao' }, 'admin'), /homologação/);
    await assert.rejects(criarPreviaCaixaTeste({ ...raw, itens: raw.itens.map(i => ({ ...i, codigo: item.codigo })) }, 'admin'), /entrada e uma mercadoria/);
    const previa = await criarPreviaCaixaTeste(raw, 'admin');
    assert.equal(previa.centavos, 20000);
    assert.deepEqual(previa.documentos, [{ modelo: 'nfse', centavos: 5000 }, { modelo: 'nfce', centavos: 15000 }]);
    const outroToken = await criarPreviaCaixaTeste(raw, 'admin');
    await assert.rejects(confirmarPrevia(previa.token, 'admin'), /revisão expirou/);
    await assert.rejects(confirmarCaixaTeste(previa.token, 'outro-usuario', 'aprovado'), /revisão de caixa válida/);
    assert.deepEqual(await confirmarCaixaTeste(previa.token, 'admin', 'recusado'), { aprovado: false, vendaId: raw.vendaId, operacoes: [] });
    await assert.rejects(confirmarCaixaTeste(previa.token, 'admin', 'aprovado'), /CSC de homologação/);
    assert.equal([...data.keys()].some(key => key.startsWith('_fiscal_operacoes/')), false);
    cscHomologacao = true;
    const aprovacoes = await Promise.all([previa.token, outroToken.token].map(token => confirmarCaixaTeste(token, 'admin', 'aprovado')));
    assert.deepEqual(aprovacoes[0], aprovacoes[1]);
    const ids = aprovacoes[0].operacoes;
    assert.equal(new Set(ids).size, 2);
    await Promise.all([...ids, ...ids].map(processarOperacaoFiscal));
    assert.equal(transmissions.length, 2);
    const consulta = await consultarCaixaTeste(raw.vendaId, 'admin');
    assert.deepEqual(consulta.documentos.map(i => i.estado), ['autorizada', 'rejeitada']);
    assert.equal(consulta.centavos, 20000);
  } finally {
    firebaseAdmin.obterFirestoreAdmin = originalDb;
    global.fetch = originalFetch;
    if (apiKey === undefined) delete process.env.NOTAS_DEV_API_KEY; else process.env.NOTAS_DEV_API_KEY = apiKey;
    if (empresa === undefined) delete process.env.NOTAS_DEV_EMPRESA_ID; else process.env.NOTAS_DEV_EMPRESA_ID = empresa;
  }
});
