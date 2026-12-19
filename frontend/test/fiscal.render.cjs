const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const frontend = path.resolve(__dirname, '..');
const rendererPath = process.env.VAGAFOGO_REACT_TEST_RENDERER || 'C:/Users/Lenovo/AppData/Local/Temp/vagafogo-access-render-tests-2026-11-25/node_modules/react-test-renderer/index.js';
const esbuild = require('esbuild');
const initialHandles = new Set(process._getActiveHandles());
test.after(() => { esbuild.stop(); for (const handle of process._getActiveHandles()) if (!initialHandles.has(handle) && handle.constructor?.name === 'MessagePort') handle.unref(); });

test('painel consulta dados autenticados, muda seções e filtra notas sem emitir', async () => {
  const built = await esbuild.build({
    stdin: { contents: `export * as React from 'react'; export {create,act} from ${JSON.stringify(rendererPath)}; export {default as Fiscal} from './src/features/fiscal/AdminFiscal';`, loader: 'tsx', resolveDir: frontend },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic',
    loader: { '.jpg': 'empty', '.png': 'empty', '.webp': 'empty' },
    define: { 'import.meta.env': '{"VITE_API_BASE":"https://fixture.invalid"}', 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'fiscal-fixture', setup(build) {
      build.onResolve({ filter: /(?:^|\/)firebase$/ }, () => ({ path: 'auth', namespace: 'fixture' }));
      build.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `export const auth={currentUser:{getIdToken:async()=> 'fixture-token'}};` }));
      build.onResolve({ filter: /\.css$/ }, () => ({ path: 'style', namespace: 'empty' }));
      build.onLoad({ filter: /.*/, namespace: 'empty' }, () => ({ contents: '' }));
      build.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: require.resolve(args.path) }));
    } }],
  });
  const mod = new Module('fiscal-fixture', module); mod.paths = module.paths; mod._compile(built.outputFiles[0].text, 'fiscal-fixture.cjs');
  const { React, create, act, Fiscal } = mod.exports;
  const previous = global.fetch; const previousAct = global.IS_REACT_ACT_ENVIRONMENT;
  const previousDocument = global.document, previousBlobUrl = URL.createObjectURL;
  let exportedBlob, exportedFilename;
  global.document = { createElement: () => ({ click() { exportedFilename = this.download; } }) };
  URL.createObjectURL = blob => { exportedBlob = blob; return 'blob:fiscal-fixture'; };
  const calls = []; global.IS_REACT_ACT_ENVIRONMENT = true;
  global.fetch = async (url, options) => {
    calls.push(String(url)); assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture-token');
    const route = new URL(url).pathname.split('/').at(-1);
    if (route === 'previa' || route === 'confirmar') assert.equal(options.method, 'POST');
    else assert.equal(options.method, undefined);
    if (route === 'zip') {
      assert.equal(new URL(url).searchParams.get('ids'), '12');
      return new Response('zip-fixture', { headers: { 'Content-Type': 'application/zip' } });
    }
    if (route === 'previa') {
      const body = JSON.parse(options.body);
      assert.equal(body.ambiente, 'homologacao');
      if (body.modelo === 'nfse') {
        assert.equal(body.centavos, 4000);
        assert.equal(body.tomadorNaoIdentificado, true);
        assert.equal(body.documento, '');
        assert.equal(body.nome, '');
        assert.deepEqual(body.itens, []);
      } else {
        assert.equal(body.modelo, 'nfce');
        assert.equal(body.centavos, 15700);
        assert.deepEqual(body.itens.map(item => item.perfil), ['brunch', 'balcao', 'balcao']);
      }
      return Response.json({ token: 'previa-fixture', modelo: body.modelo, ambiente: body.ambiente, centavos: body.centavos });
    }
    if (route === 'confirmar') assert.deepEqual(JSON.parse(options.body), { token: 'previa-fixture', confirmado: true });
    const fixtures = {
      status: { configurado: true, ambiente: 'producao' }, saldo: { notas_disponiveis: 0 },
      certificado: { certificado: { definido: false, validade: null, dias_restantes: null, status: 'falta' } },
      prontidao: { prontidao: { pronto: false, itens: [{ id: 'a1', estado: 'falta', titulo: 'Certificado A1', detalhe: 'Envie o certificado.' }] } },
      notas: { notas: [{ nota_id: 12, nfse_numero: '00012', status: 'emitida', valor: '125.50', tomador_razao: 'Cliente de teste', competencia: '2026-12' }] },
      catalogo: { itens: [
        { codigo: '1', descricao: 'Brunch Adulto', perfil: 'brunch', centavos: 12000 },
        { codigo: '2', descricao: 'Água', perfil: 'balcao', centavos: 650 },
        { codigo: '3', descricao: 'Geleia', perfil: 'balcao', centavos: 2400 },
        { codigo: '4', descricao: 'Trilha', perfil: 'trilha', centavos: 4000 },
      ] },
      confirmar: { id: 'manual-fixture' }, pedidos: { operacoes: [], proximo: null },
    };
    return new Response(JSON.stringify(fixtures[route]), { headers: { 'Content-Type': 'application/json' } });
  };
  let view;
  const text = () => JSON.stringify(view.toJSON());
  const directText = (node, label) => node.children.some(child => typeof child === 'string' && child.trim() === label);
  const button = label => view.root.findAllByType('button').find(b => directText(b, label) || b.findAllByType('span').some(s => directText(s, label)));
  try {
    await act(async () => { view = create(React.createElement(Fiscal)); });
    assert.match(text(), /Conexão verificada/); assert.match(text(), /Aguardando envio/); assert.doesNotMatch(text(), /Cliente de teste/);
    await act(async () => button('Configuração fiscal').props.onClick());
    assert.match(text(), /Preparação do emissor/); assert.match(text(), /Catálogo privado do CPlug/); assert.doesNotMatch(text(), /Cliente de teste/);
    await act(async () => button('Histórico de serviços').props.onClick());
    assert.match(text(), /Cliente de teste/);
    await act(async () => view.root.findAllByType('input').find(i => i.props.type === 'search').props.onChange({ target: { value: 'inexistente' } }));
    assert.doesNotMatch(text(), /Cliente de teste/);
    assert.match(text(), /Nenhuma nota nesta consulta/);
    await act(async () => button('Limpar filtros').props.onClick());
    assert.match(text(), /Cliente de teste/);
    await act(async () => button('Exportar página CSV').props.onClick());
    assert.equal(exportedFilename, 'notas-vagafogo-pagina-1.csv');
    assert.match(await exportedBlob.text(), /Cliente de teste/);
    assert.match(await exportedBlob.text(), /125.50/);
    await act(async () => button('Baixar PDF e XML em ZIP').props.onClick());
    assert.equal(exportedFilename, 'nfse-vagafogo-pagina-1.zip');
    assert.equal(await exportedBlob.text(), 'zip-fixture');
    await act(async () => view.root.findByType('select').props.onChange({ target: { value: 'rejeitada' } }));
    assert.ok(calls.some(url => url.includes('status=rejeitada')));
    await act(async () => button('Manual fiscal').props.onClick());
    assert.match(text(), /Da venda ao documento fiscal/);
    assert.equal(view.root.findByProps({ className: 'fiscal-manual' }).findAllByType('details').length, 6);
    assert.ok(calls.every(url => !url.includes('/avulsa') && !url.includes('cancelar')));
    await act(async () => button('Visão geral').props.onClick());
    const trilha = view.root.findAllByType('button').find(b => b.props.className === 'fiscal-portal-sale' && b.findAllByType('strong').some(s => s.children.includes('Trilha')));
    await act(async () => trilha.props.onClick());
    assert.match(text(), /NFS-e · serviço/);
    assert.ok(view.root.findAllByType('button').some(b => b.props['aria-pressed'] === true && b.findAllByType('strong').some(s => s.children.includes('Trilha'))));
    await act(async () => view.root.findAllByType('input').find(i => i.props.inputMode === 'decimal').props.onChange({ target: { value: '40,00' } }));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /CPF ou CNPJ/);
    const identificacao = view.root.findAllByType('label').find(label => directText(label, 'Identificação do cliente'));
    await act(async () => identificacao.findByType('select').props.onChange({ target: { value: 'nao_identificado' } }));
    assert.doesNotMatch(text(), /CPF ou CNPJ/);
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /HOMOLOGAÇÃO · SEM VALOR FISCAL/);
    assert.ok(calls.every(url => !url.endsWith('/confirmar')));
    await act(async () => button('Enviar teste').props.onClick());
    assert.ok(calls.some(url => url.endsWith('/confirmar')));
    assert.match(text(), /Acompanhamento/);
    await act(async () => button('Visão geral').props.onClick());
    const fichaBrunch = view.root.findAllByType('button').find(b => b.props.className === 'fiscal-portal-sale' && b.findAllByType('strong').some(s => s.children.includes('Brunch')));
    await act(async () => fichaBrunch.props.onClick());
    const catalogSelect = () => view.root.findAllByType('label').find(label => directText(label, 'Item do catálogo')).findByType('select');
    assert.deepEqual(catalogSelect().findAllByType('option').map(option => option.props.value), ['', '1', '2', '3']);
    for (const code of ['1', '2', '3']) {
      await act(async () => catalogSelect().props.onChange({ target: { value: code } }));
      await act(async () => button('Adicionar item').props.onClick());
    }
    const produtos = view.root.findAllByType('button').find(b => b.props['aria-pressed'] === false && b.findAllByType('strong').some(s => s.children.includes('Produtos de balcão')));
    await act(async () => produtos.props.onClick());
    const quantidades = view.root.findAllByType('input').filter(i => i.props.type === 'number');
    assert.equal(quantidades.length, 3);
    await act(async () => quantidades[1].props.onChange({ target: { value: '2' } }));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /R\$\s*157,00/);
  } finally { if (view) await act(async () => view.unmount()); global.fetch = previous; global.IS_REACT_ACT_ENVIRONMENT = previousAct; global.document = previousDocument; URL.createObjectURL = previousBlobUrl; }
});
