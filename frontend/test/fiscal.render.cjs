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
    calls.push(String(url)); assert.equal(options.headers.Authorization, 'Bearer fixture-token'); assert.equal(options.method, undefined);
    const route = new URL(url).pathname.split('/').at(-1);
    const fixtures = {
      status: { configurado: true, ambiente: 'producao' }, saldo: { notas_disponiveis: 0 },
      certificado: { certificado: { definido: false, validade: null, dias_restantes: null, status: 'falta' } },
      prontidao: { prontidao: { pronto: false, itens: [{ id: 'a1', estado: 'falta', titulo: 'Certificado A1', detalhe: 'Envie o certificado.' }] } },
      notas: { notas: [{ nota_id: 12, nfse_numero: '00012', status: 'emitida', valor: '125.50', tomador_razao: 'Cliente de teste', competencia: '2026-12' }] },
    };
    return new Response(JSON.stringify(fixtures[route]), { headers: { 'Content-Type': 'application/json' } });
  };
  let view;
  const text = () => JSON.stringify(view.toJSON());
  const button = label => view.root.findAllByType('button').find(b => b.children.some(child => typeof child === 'string' && child.trim() === label));
  try {
    await act(async () => { view = create(React.createElement(Fiscal)); });
    assert.match(text(), /Conexão verificada/); assert.match(text(), /Aguardando envio/); assert.match(text(), /Cliente de teste/);
    await act(async () => button('Configuração fiscal').props.onClick());
    assert.match(text(), /Cadastro e orientação/); assert.doesNotMatch(text(), /Cliente de teste/);
    await act(async () => button('Histórico e documentos').props.onClick());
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
    await act(async () => view.root.findByType('select').props.onChange({ target: { value: 'rejeitada' } }));
    assert.ok(calls.some(url => url.includes('status=rejeitada')));
    await act(async () => button('Rotina e ajuda').props.onClick());
    assert.match(text(), /Da venda ao documento fiscal/);
    assert.equal(view.root.findAllByType('details').length, 6);
    assert.ok(calls.every(url => !url.includes('/avulsa') && !url.includes('cancelar')));
  } finally { if (view) await act(async () => view.unmount()); global.fetch = previous; global.IS_REACT_ACT_ENVIRONMENT = previousAct; global.document = previousDocument; URL.createObjectURL = previousBlobUrl; }
});
