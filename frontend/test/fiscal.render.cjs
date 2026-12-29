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
    loader: { '.jpg': 'empty', '.png': 'empty', '.webp': 'dataurl' },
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
  let exportedBlob, exportedFilename, operacao, falhaDownload = false, falhaPrevia = false, falhaConfirmacao = false;
  global.document = { createElement: () => ({ click() { exportedFilename = this.download; } }) };
  URL.createObjectURL = blob => { exportedBlob = blob; return 'blob:fiscal-fixture'; };
  const calls = []; global.IS_REACT_ACT_ENVIRONMENT = true;
  let vendaCaixa, cscCaixa = false;
  let vendaPdv;
  const produtosPdv = [
    { codigo: '1', descricao: 'Brunch Adulto', perfil: 'brunch', centavos: 13000, ativo: true, versao: 0, temFoto: false },
    { codigo: '2', descricao: 'Brunch Infantil 5-12 Anos', perfil: 'brunch', centavos: 5000, ativo: true, versao: 0, temFoto: false },
    { codigo: '4', descricao: 'Trilha Adulto', perfil: 'trilha', centavos: 4000, ativo: true, versao: 0, temFoto: false },
    ...Array.from({ length: 7 }, (_, index) => ({ codigo: `produto-${index}`, descricao: `Produto ${index}`, perfil: 'balcao', centavos: 700, ativo: true, versao: 0, temFoto: false })),
  ];
  global.fetch = async (url, options) => {
    calls.push(String(url)); assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer fixture-token');
    const requestUrl = new URL(url);
    const route = requestUrl.pathname.split('/').at(-1);
    if (requestUrl.pathname.endsWith('/pdv/catalogo')) return Response.json({ itens: produtosPdv });
    if (requestUrl.pathname.endsWith('/pdv/vendas') && options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.deepEqual(body.itens, [{ codigo: '1', quantidade: 1, versao: 0, centavos: 13000, perfil: 'brunch' },
        { codigo: '4', quantidade: 1, versao: 0, centavos: 4000, perfil: 'trilha' }]);
      assert.equal(body.meio, 'dinheiro');
      assert.equal(body.cliente, undefined);
      vendaPdv = body.id;
      return Response.json({ id: body.id });
    }
    if (vendaPdv && route === vendaPdv) return Response.json({ id: vendaPdv, centavos: 17000, meio: 'dinheiro', estado: 'pago',
      referenciaVenda: `PDV-${vendaPdv}`, documentos: [{ id: 'pdv-brunch', modelo: 'nfce', centavos: 13000, estado: 'autorizada' },
        { id: 'pdv-trilha', modelo: 'nfse', centavos: 4000, estado: 'autorizada' }] });
    if (route === 'resumo') return Response.json({
      serie: [{ data: '2026-12-19', autorizadas: 4, emProcessamento: 1, revisar: 2 }],
      modelos: { nfce: 2, nfse: 2, nfe: 0 }, centavosAutorizados: 12345, parcial: false,
    });
    if (route === 'emitente') return Response.json({ ie: true, csc: true, cscHomologacao: cscCaixa, seriesProducao: [] });
    if (route === 'operacoes') {
      const base = { ambiente: 'producao', atualizadoEm: Date.UTC(2026, 11, 19, 15) };
      const grupo = requestUrl.searchParams.get('grupo');
      const operacoes = grupo === 'revisar' ? [
        { ...base, id: 'reserva-nota', modelo: 'nfce', centavos: 17368, estado: 'rejeitada', motivo: 'Rejeição 717',
          reservaId: 'reserva-autorizada', reenvioAgendadoPara: Date.UTC(2026, 11, 22, 14) },
        { ...base, id: 'balcao-nota', modelo: 'nfe', centavos: 10000, estado: 'rejeitada', referenciaVenda: 'BALCAO-CORRIGIR' },
      ] : grupo === 'autorizadas' ? [
        { ...base, id: 'autorizada', modelo: 'nfse', centavos: 12345, estado: 'autorizada', notaId: '1138' },
      ] : [];
      return Response.json({ operacoes, total: operacoes.length, pagina: 0, limite: 15, centavos: 12345, parcial: false });
    }
    if (['previa', 'confirmar', 'verificar', 'revisar'].includes(route)) assert.equal(options.method, 'POST');
    else assert.equal(options.method, undefined);
    if (route === 'zip') {
      assert.equal(new URL(url).searchParams.get('ids'), '12');
      return new Response('zip-fixture', { headers: { 'Content-Type': 'application/zip' } });
    }
    if (route === 'notas' && requestUrl.searchParams.has('ambiente')) {
      const ambiente = requestUrl.searchParams.get('ambiente');
      const offset = requestUrl.searchParams.get('offset');
      const nota = ambiente === 'homologacao'
        ? { nota_id: 1137, nfse_numero: '1', status: 'rejeitada', valor: '40.00' }
        : offset === '1' ? { nota_id: 1136, nfse_numero: '31', status: 'emitida', valor: '25.00' }
          : { nota_id: 1138, nfse_numero: '32', status: 'emitida', valor: '40.00', competencia_fiscal: '2026-12' };
      return Response.json({ total: ambiente === 'producao' ? 2 : 1, notas: [nota] });
    }
    if (route === 'danfse' || route === 'xml') {
      assert.equal(requestUrl.pathname, `/crm/fiscal/notas/1138/${route}`);
      if (falhaDownload) return Response.json({ error: 'Documento indisponível no emissor.' }, { status: 502 });
      return new Response(`${route}-fixture`);
    }
    if (requestUrl.pathname.includes('/caixa-teste/')) {
      if (route === 'previa') {
        const body = JSON.parse(options.body);
        assert.equal(body.forma, 'cartao_credito');
        assert.deepEqual(body.itens, [{ codigo: '4', quantidade: 1, centavos: 5000 }, { codigo: '1', quantidade: 1, centavos: 15000 }]);
        vendaCaixa = body.vendaId;
        return Response.json({ token: 'previa-caixa', centavos: 20000, documentos: [{ modelo: 'nfse', centavos: 5000 }, { modelo: 'nfce', centavos: 15000 }] });
      }
      if (route === 'confirmar') {
        const { token, resultado } = JSON.parse(options.body);
        assert.equal(token, 'previa-caixa');
        return Response.json({ aprovado: resultado === 'aprovado', vendaId: vendaCaixa });
      }
      assert.equal(route, vendaCaixa);
      return Response.json({ referenciaVenda: 'CAIXA-TESTE-123', autorizacao: 'TESTE-123', centavos: 20000,
        documentos: [{ id: 'caixa-servico', notaId: '1138', modelo: 'nfse', centavos: 5000, estado: 'autorizada' },
          { id: 'caixa-produto', modelo: 'nfce', centavos: 15000, estado: 'rejeitada', motivo: 'Erro simulado de mercadoria.' }] });
    }
    if (route === 'previa') {
      if (falhaPrevia) return Response.json({ error: 'Confira a classificação dos itens.' }, { status: 422 });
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
      return Response.json({ token: `previa-${body.modelo}`, modelo: body.modelo, ambiente: body.ambiente, centavos: body.centavos });
    }
    if (route === 'confirmar') {
      if (falhaConfirmacao) throw new TypeError('Failed to fetch');
      const { token, confirmado } = JSON.parse(options.body);
      assert.equal(confirmado, true);
      assert.match(token, /^previa-nf(?:s|c)e$/);
      operacao = token === 'previa-nfse'
        ? { id: 'manual-fixture', modelo: 'nfse', centavos: 4000, estado: 'pendente' }
        : { id: 'compra-fixture', modelo: 'nfce', centavos: 15700, estado: 'rejeitada', motivo: 'Confira a tributação.' };
      operacao = { ...operacao, ambiente: 'homologacao', atualizadoEm: Date.now() };
      return Response.json({ id: operacao.id }, { status: 202 });
    }
    if (route === 'verificar') {
      assert.equal(requestUrl.pathname, '/crm/fiscal/emissao/pedidos/manual-fixture/verificar');
      operacao = { ...operacao, estado: 'autorizada', notaId: '1138' };
      return Response.json(operacao);
    }
    if (route === 'reservas') {
      const reservas = [{ id: 'reserva-autorizada', atividade: 'Trilha Vagafogo', nome: 'Visitante de teste', data: '2026-12-19', horario: '14:00',
        pagoEm: Date.UTC(2026, 11, 19, 15), centavos: 4000, forma: 'PIX', estado: 'enviada',
        documentos: [{ id: 'reserva-nfse', notaId: '1138', centavos: 4000, modelo: 'nfse', estado: 'autorizada' }] },
      { id: 'reserva-combo', atividade: 'Brunch + Trilha', nome: 'Equipe de teste', pagoEm: Date.UTC(2026, 11, 19, 15), centavos: 16000,
        forma: 'CREDIT_CARD', estado: 'aguardando', pendencia: 'vinculo', motivo: 'O Asaas não retornou os dados do comprovante.',
        referenciaAsaas: 'pay_fixture', instituicaoAsaas: '19540550000121',
        parcelas: { brunch: 12235, trilha: 3765 }, brunchPendente: true,
        documentos: [{ id: 'combo-trilha', notaId: '1138', centavos: 3765, modelo: 'nfse', estado: 'autorizada' }] },
      { id: 'reserva-removida', centavos: null, pagoEm: Date.UTC(2026, 11, 27, 15), origemIndisponivel: true,
        cancelada: true, estado: 'origem_indisponivel', documentos: [] },
      { id: 'reserva-valor-alterado', atividade: 'Combo revisado', nome: 'Cliente de teste', centavos: 90000,
        pagoEm: Date.UTC(2026, 11, 28, 15), forma: 'CREDIT_CARD', estado: 'pendencia', pendencia: 'pagamento',
        motivo: 'A cobrança confirmada no Asaas é de R$ 340,00 e o cadastro da reserva está em R$ 900,00.', documentos: [] }];
      return Response.json({ reservas: requestUrl.searchParams.has('id') ? reservas.filter(item => item.id === requestUrl.searchParams.get('id')) : reservas });
    }
    if (route === 'revisar') {
      assert.equal(requestUrl.pathname, '/crm/fiscal/emissao/reservas/reserva-combo/revisar');
      assert.deepEqual(JSON.parse(options.body), {});
      return Response.json({ estado: 'aguardando' });
    }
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
      pedidos: { operacoes: operacao ? [operacao] : [], proximo: null },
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
    assert.match(text(), /Autorizações por dia/); assert.match(text(), /R\$\s*123,45/);
    assert.ok(calls.some(url => url.endsWith('/resumo?dias=7')));
    await act(async () => view.root.findByType('select').props.onChange({ target: { value: '30' } }));
    assert.ok(calls.some(url => url.endsWith('/resumo?dias=30')));
    assert.equal(button('Precisam de atenção').props['data-alerta'], true);
    await act(async () => button('Valor autorizado').props.onClick());
    assert.ok(calls.some(url => url.includes('/operacoes?dias=30&grupo=autorizadas')));
    await act(async () => button('PDF').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.pdf');
    await act(async () => view.root.findByProps({ 'aria-label': 'Fechar detalhes do indicador' }).props.onClick());
    await act(async () => button('Em processamento').props.onClick());
    assert.match(text(), /Nenhuma nota em processamento neste período/);
    await act(async () => view.root.findByProps({ 'aria-label': 'Fechar detalhes do indicador' }).props.onClick());
    await act(async () => button('Precisam de atenção').props.onClick());
    assert.match(text(), /Reenvio automático agendado/);
    assert.equal(view.root.findAllByType('button').filter(b => directText(b, 'Corrigir nota')).length, 1);
    assert.equal(button('Verificar situação'), undefined);
    await act(async () => button('Ver reserva').props.onClick());
    assert.ok(calls.some(url => url.includes('/emissao/reservas?id=reserva-autorizada')));
    await act(async () => button('Visão geral').props.onClick());
    assert.equal(view.root.findByType('select').props.value, 30);
    await act(async () => button('Precisam de atenção').props.onClick());
    await act(async () => button('Corrigir nota').props.onClick());
    assert.ok(view.root.findAllByType('strong').some(e => e.children.join('') === 'Corrigir nota · BALCAO-CORRIGIR'));
    assert.ok(view.root.findAllByType('select').some(input => input.props.disabled && input.props.value === 'nfe'));
    assert.equal(calls.some(url => /\/(previa|confirmar|verificar)$/.test(url)), false);
    await act(async () => button('Configuração fiscal').props.onClick());
    assert.match(text(), /Preparação do emissor/); assert.match(text(), /Regras fiscais de balcão/); assert.doesNotMatch(text(), /Cliente de teste/);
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
    assert.match(text(), /Aguardando autorização/);
    assert.equal(button('Baixar PDF'), undefined);
    await act(async () => button('Verificar situação').props.onClick());
    assert.match(text(), /Nota emitida com sucesso/);
    falhaDownload = true;
    await act(async () => button('Baixar PDF').props.onClick());
    assert.match(text(), /Falha ao baixar o PDF/);
    falhaDownload = false;
    await act(async () => button('Baixar PDF').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.pdf');
    await act(async () => button('Baixar XML').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.xml');
    await act(async () => button('Ver acompanhamento').props.onClick());
    assert.equal(view.root.findByProps({ placeholder: 'Pedido ou nota' }).props.value, 'manual-fixture');
    await act(async () => button('NFS-e · serviço').props.onClick());
    assert.match(text(), /NFS-e[\s\S]{0,30}32/);
    assert.match(text(), /Autorizada/);
    assert.match(text(), /Competência 2026-12/);
    await act(async () => button('PDF').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.pdf');
    await act(async () => button('XML').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.xml');
    await act(async () => button('Próxima').props.onClick());
    assert.match(text(), /NFS-e[\s\S]{0,30}31/);
    await act(async () => view.root.findByType('select').props.onChange({ target: { value: 'homologacao' } }));
    assert.ok(calls.some(url => url.endsWith('notas?ambiente=homologacao&offset=0')));
    assert.equal(button('PDF'), undefined);
    await act(async () => button('Visão geral').props.onClick());
    const fichaBrunch = view.root.findAllByType('button').find(b => b.props.className === 'fiscal-portal-sale' && b.findAllByType('strong').some(s => s.children.includes('Brunch')));
    await act(async () => fichaBrunch.props.onClick());
    const catalogInput = () => view.root.findByProps({ role: 'combobox' });
    const catalogOptions = () => view.root.findAllByProps({ role: 'option' });
    const typeCatalog = (value) => act(async () => catalogInput().props.onChange({ target: { value } }));
    await act(async () => catalogInput().props.onFocus({ currentTarget: {} }));
    assert.equal(catalogOptions().length, 3);
    await typeCatalog('trilha');
    assert.match(text(), /Nenhum item encontrado/);
    assert.equal(catalogOptions().length, 0);
    assert.equal(button('Adicionar item').props.disabled, true);
    for (const [i, term] of ['adulto brunch', 'agua', '3'].entries()) {
      await typeCatalog(term);
      assert.equal(catalogOptions().length, 1);
      if (i === 1) {
        let prevented = false;
        await act(async () => catalogInput().props.onKeyDown({ key: 'Enter', nativeEvent: {}, preventDefault() { prevented = true; } }));
        assert.equal(prevented, true);
      } else await act(async () => catalogOptions()[0].props.onClick());
      assert.equal(catalogInput().props['aria-expanded'], false);
      await act(async () => button('Adicionar item').props.onClick());
      assert.equal(catalogInput().props.value, '');
    }
    const produtos = view.root.findAllByType('button').find(b => b.props['aria-pressed'] === false && b.findAllByType('strong').some(s => s.children.includes('Produtos de balcão')));
    await act(async () => produtos.props.onClick());
    const quantidades = view.root.findAllByType('input').filter(i => i.props.type === 'number');
    assert.equal(quantidades.length, 3);
    await act(async () => quantidades[1].props.onChange({ target: { value: '2' } }));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    falhaPrevia = true;
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /Revise os dados da nota/);
    assert.match(text(), /Confira a classificação dos itens/);
    await act(async () => button('Voltar à nota').props.onClick());
    falhaPrevia = false;
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /R\$\s*157,00/);
    await act(async () => button('Enviar teste').props.onClick());
    assert.match(text(), /Nota rejeitada/);
    assert.match(text(), /Confira a tributação/);
    assert.equal(button('Baixar XML'), undefined);
    await act(async () => button('Corrigir dados').props.onClick());
    assert.match(text(), /Cliente e dados fiscais/);
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    falhaConfirmacao = true;
    await act(async () => button('Enviar teste').props.onClick());
    assert.match(text(), /Envio a confirmar/);
    assert.match(text(), /Confira Acompanhamento antes de tentar emitir novamente/);
    assert.equal(button('Baixar XML'), undefined);
    await act(async () => button('Ver acompanhamento').props.onClick());
    await act(async () => button('Notas das reservas').props.onClick());
    assert.match(text(), /Visitante de teste/);
    assert.match(text(), /Nova consulta ao Asaas agendada/);
    assert.match(text(), /pay_fixture/);
    assert.match(text(), /Reserva não encontrada no cadastro/);
    assert.match(text(), /Valor indisponível/);
    assert.doesNotMatch(text(), /R\$\s*0,00/);
    assert.match(text(), /eventuais|complemento foi recebido/);
    assert.ok(button('Reavaliar pagamento'));
    await act(async () => button('PDF').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.pdf');
    assert.match(text(), /Vínculo fiscal do pagamento do brunch/);
    assert.match(text(), /O Asaas não retornou os dados do comprovante/);
    assert.match(text(), /R\$\s*122,35/);
    assert.doesNotMatch(text(), /Parcela da trilha|Competência da NFS-e|Endereço fiscal em Goiás/);
    assert.equal(button('Salvar vínculo e reavaliar').props.disabled, false);
    const revisaoVinculo = view.root.findAllByType('form').find(form => form.findAllByType('input').some(input => input.props.value === 'pay_fixture'));
    assert.ok(revisaoVinculo.findAllByType('input').some(input => input.props.value === '19.540.550/0001-21'));
    await act(async () => revisaoVinculo.props.onSubmit({ preventDefault() {} }));
    await act(async () => button('Consultar Asaas').props.onClick());
    assert.ok(calls.some(url => url.endsWith('/reserva-combo/revisar')));
    await act(async () => view.root.findByProps({ placeholder: 'Cole o código da reserva' }).props.onChange({ target: { value: 'reserva-autorizada' } }));
    await act(async () => view.root.findAllByType('form')[0].props.onSubmit({ preventDefault() {} }));
    assert.doesNotMatch(text(), /Equipe de teste/);
    await act(async () => button('Configuração do PDV').props.onClick());
    await act(async () => button('Importar planilha').props.onClick());
    assert.match(text(), /Importar catálogo do CPlug/);
    await act(async () => button('Simulação do caixa').props.onClick());
    const artesCaixa = view.root.findAllByProps({ className: 'fiscal-step-art' }).map(step => step.findAllByType('img')[0].props.src);
    assert.equal(new Set(artesCaixa).size, 3);
    for (const [term, descricao] of [['trilha', 'Trilha'], ['brunch adulto', 'Brunch Adulto']]) {
      await typeCatalog(term);
      await act(async () => catalogOptions().find(option => option.findAllByType('span').some(span => directText(span, descricao))).props.onClick());
      await act(async () => button('Adicionar item').props.onClick());
    }
    const precosCaixa = view.root.findAllByType('input').filter(i => i.props.inputMode === 'decimal');
    await act(async () => precosCaixa[0].props.onChange({ target: { value: '50,00' } }));
    await act(async () => precosCaixa[1].props.onChange({ target: { value: '150,00' } }));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /Pagamento único/);
    assert.match(text(), /R\$\s*200,00/);
    assert.match(text(), /CSC de homologação da NFC-e/);
    assert.equal(button('Enviar à homologação').props.disabled, true);
    await act(async () => button('Simular recusa').props.onClick());
    assert.match(text(), /Pagamento de teste recusado/);
    assert.doesNotMatch(text(), /Pagamento de teste aprovado/);
    const consultasAntes = calls.length;
    await act(async () => button('Simular aprovação').props.onClick());
    assert.match(text(), /Simulação concluída/);
    assert.match(text(), /sem transmissão de notas/);
    assert.equal(calls.length, consultasAntes);
    assert.equal(button('PDF'), undefined);
    await act(async () => button('Voltar à revisão').props.onClick());
    assert.match(text(), /R\$\s*200,00/);
    cscCaixa = true;
    await act(async () => button('Atualizar situação').props.onClick());
    assert.equal(button('Enviar à homologação').props.disabled, false);
    await act(async () => button('Enviar à homologação').props.onClick());
    assert.match(text(), /Pagamento de teste aprovado/);
    assert.match(text(), /Autorizada/);
    assert.match(text(), /Erro simulado de mercadoria/);
    await act(async () => button('PDF').props.onClick());
    assert.equal(exportedFilename, 'nfse-1138.pdf');
    await act(async () => view.update(React.createElement(Fiscal, { expanded: true })));
    const nav = view.root.findByProps({ 'aria-label': 'Seções do painel fiscal' });
    const icons = nav.findAllByProps({ className: 'fiscal-submenu' }).flatMap(submenu => submenu.findAllByType('button')).map(item => item.findByType('img').props.src);
    assert.equal(icons.length, 11);
    assert.equal(new Set(icons).size, icons.length, 'Cada aba usa uma arte distinta');
    const grupos = nav.findAllByProps({ className: 'fiscal-menu-group-toggle' });
    assert.equal(new Set(grupos.map(item => item.findByType('img').props.src)).size, 3);
    assert.ok(grupos.every(item => !icons.includes(item.findByType('img').props.src)));
    await act(async () => grupos[1].props.onPointerEnter({ pointerType: 'mouse' }));
    assert.equal(grupos[1].props['aria-expanded'], true);
    assert.equal(grupos[0].props['aria-expanded'], false);
    assert.equal(grupos[2].props['aria-expanded'], true);
    assert.equal(view.root.findByProps({ id: 'fiscal-menu-operacao' }).props.inert, true);
    await act(async () => nav.props.onPointerLeave({ pointerType: 'mouse' }));
    assert.equal(grupos[1].props['aria-expanded'], false);
    assert.equal(grupos[2].props['aria-expanded'], true);
    const avatar = view.root.findByProps({ className: 'fiscal-profile-avatar' }).findByType('img').props.src;
    assert.ok(!icons.includes(avatar), 'O ícone do perfil tem arte própria');
    await act(async () => button('Caixa').props.onClick());
    assert.equal(view.root.findAllByProps({ 'aria-label': 'Adicionar Brunch Adulto' }).length, 0);
    await act(async () => view.root.findByProps({ 'aria-label': 'Próxima página de catálogo' }).props.onClick());
    assert.ok(view.root.findByProps({ 'aria-label': 'Adicionar Produto 6' }));
    await act(async () => view.root.findByProps({ 'aria-label': 'Filtrar: Brunch' }).props.onClick());
    const escolha = view.root.findByProps({ 'aria-label': 'Escolher categoria do brunch' });
    assert.ok(escolha.findAllByType('option').some(item => item.children.join('').startsWith('Infantil 5-12 Anos')));
    await act(async () => escolha.props.onChange({ target: { value: '1' } }));
    assert.ok(view.root.findByProps({ 'aria-label': 'Aumentar Brunch Adulto' }));
    await act(async () => view.root.findByProps({ 'aria-label': 'Filtrar: Serviço' }).props.onClick());
    await act(async () => view.root.findByProps({ 'aria-label': 'Adicionar Trilha Adulto' }).props.onClick());
    await act(async () => button('Revisar e pagar').props.onClick());
    assert.match(text(), /R\$\s*170,00/);
    assert.match(text(), /CPF ou CNPJ/);
    const atualizaDocumentoPdv = valor => view.root.findAllByType('label').find(label => label.children.includes('CPF ou CNPJ'))
      .findByType('input').props.onChange({ target: { value: valor } });
    await act(async () => atualizaDocumentoPdv('11222333000181'));
    assert.ok(button('Continuar para endereço'));
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.ok(button('Gerar QR Code Pix'));
    assert.ok(button('Voltar aos dados'));
    await act(async () => button('Voltar aos dados').props.onClick());
    await act(async () => atualizaDocumentoPdv(''));
    await act(async () => view.root.findAllByType('input').filter(i => i.props.name === 'pdv-meio')[1].props.onChange());
    assert.doesNotMatch(text(), /CPF ou CNPJ/);
    await act(async () => view.root.findByType('form').props.onSubmit({ preventDefault() {} }));
    assert.match(text(), /Pagamento confirmado/);
    assert.match(text(), /NFC-e · Produtos e brunch/);
    assert.match(text(), /NFS-e · Serviços/);
    await act(async () => button('Gerenciar produtos').props.onClick());
    await act(async () => view.root.findByProps({ 'aria-label': 'Editar Brunch Adulto' }).props.onClick());
    assert.ok(view.root.findAllByType('input').some(i => i.props.type === 'file'));
    assert.match(text(), /Produto · NFC-e \/ NF-e/);
  } finally { if (view) await act(async () => view.unmount()); global.fetch = previous; global.IS_REACT_ACT_ENVIRONMENT = previousAct; global.document = previousDocument; URL.createObjectURL = previousBlobUrl; }
});
