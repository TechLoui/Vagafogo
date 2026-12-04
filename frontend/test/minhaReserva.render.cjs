// Opt-in real-component regression: node --test frontend/test/minhaReserva.render.cjs
// Uses the matching external renderer also used by affiliateAccess.render.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const { createRequire } = Module;
const frontend = path.resolve(__dirname, '..');
const projectRequire = createRequire(path.join(frontend, 'package.json'));
const React = projectRequire('react');
const sourcePath = path.join(frontend, 'src/pages/MinhaReserva.tsx');
let rendererPath = process.env.VAGAFOGO_REACT_TEST_RENDERER;
if (!rendererPath) {
  try { rendererPath = projectRequire.resolve('react-test-renderer'); }
  catch { rendererPath = path.join(process.env.LOCALAPPDATA || '', 'Temp/vagafogo-access-render-tests-2026-11-25/node_modules/react-test-renderer/index.js'); }
}
assert.equal(createRequire(rendererPath)('./package.json').version, projectRequire('react/package.json').version);
let runtime;
const originalFetch = global.fetch, originalWindow = global.window, originalAct = global.IS_REACT_ACT_ENVIRONMENT;
const initialHandles = new Set(process._getActiveHandles());
const flush = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
const textOf = value => typeof value === 'string' || typeof value === 'number' ? String(value)
  : Array.isArray(value) ? value.map(textOf).join('') : value?.children ? textOf(value.children) : '';
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test.before(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { location: { search: '?codigo=LEGACY_CODE_MUST_NOT_BE_REQUIRED' } };
  const build = await projectRequire('esbuild').build({
    stdin: { contents: `export {act,create} from ${JSON.stringify(rendererPath)}; export {MemoryRouter} from 'react-router-dom'; export {MinhaReserva} from ${JSON.stringify(sourcePath)};`, resolveDir: frontend, loader: 'tsx' },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.jpg': 'dataurl' },
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': JSON.stringify({ VITE_API_BASE: 'http://local-fixture.invalid' }) },
    plugins: [{ name: 'same-react-runtime', setup(builder) {
      builder.onResolve({ filter: /^react(?:\/.*)?$/ }, args => ({ path: projectRequire.resolve(args.path) }));
    } }],
  });
  const loaded = new Module(sourcePath);
  loaded.filename = sourcePath; loaded.paths = Module._nodeModulePaths(frontend);
  loaded._compile(build.outputFiles[0].text, sourcePath);
  runtime = loaded.exports;
});

test.after(() => {
  global.fetch = originalFetch; global.window = originalWindow; global.IS_REACT_ACT_ENVIRONMENT = originalAct;
  projectRequire('esbuild').stop();
  for (const handle of process._getActiveHandles()) if (!initialHandles.has(handle) && handle.constructor?.name === 'MessagePort') handle.unref();
});

async function fixture(responses = []) {
  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url, ...options, payload: JSON.parse(options.body) });
    const next = responses.shift();
    assert.ok(next, 'Unexpected fixture request');
    return typeof next === 'function' ? next() : json(next.data ?? next, next.status ?? 200);
  };
  let tree;
  await runtime.act(async () => { tree = runtime.create(React.createElement(runtime.MemoryRouter, null, React.createElement(runtime.MinhaReserva))); await flush(); });
  return {
    calls,
    get tree() { return tree; },
    get text() { return textOf(tree.toJSON()).replace(/\s+/g, ' '); },
    async cpf(value) { await runtime.act(async () => { tree.root.findByProps({ id: 'cpf-consulta' }).props.onChange({ target: { value } }); await flush(); }); },
    async submit() { await runtime.act(async () => { await tree.root.findByType('form').props.onSubmit({ preventDefault() {} }); await flush(); }); },
    async click(label) { const button = tree.root.findAllByType('button').find(item => textOf(item.props.children).trim() === label); assert.ok(button, `Button ${label}`); await runtime.act(async () => { button.props.onClick(); await flush(); }); },
    async close() { await runtime.act(async () => { tree.unmount(); await flush(); }); },
  };
}

test('CPF-only lookup ignores legacy code query and sends no code or other identifiers', async () => {
  const f = await fixture([{ reservas: [] }]);
  try {
    assert.equal(f.tree.root.findAllByType('input').length, 1);
    assert.doesNotMatch(f.text, /código|comprovante/i);
    await f.cpf('52998224725');
    assert.equal(f.tree.root.findByProps({ id: 'cpf-consulta' }).props.value, '529.982.247-25');
    await f.submit();
    assert.equal(f.calls.length, 1);
    assert.equal(f.calls[0].url, 'http://local-fixture.invalid/api/public/reservations/lookup');
    assert.equal(f.calls[0].method, 'POST');
    assert.deepEqual(f.calls[0].payload, { cpf: '52998224725' });
  } finally { await f.close(); }
});

test('an incomplete CPF is rejected locally without a lookup', async () => {
  const f = await fixture();
  try {
    await f.cpf('123'); await f.submit();
    assert.match(f.tree.root.findByProps({ role: 'alert' }).props.children, /11 dígitos/);
    assert.equal(f.calls.length, 0);
  } finally { await f.close(); }
});

test('multiple operational results preserve status and never display IDs or personal fields', async () => {
  const f = await fixture([{ reservas: [
    { id: 'consulta_DO_NOT_RENDER_ID', atividade: 'Brunch', data: '2026-12-19', horario: '09:00', participantes: 4, valor: 320, status: 'paid',
      nome: 'DO_NOT_RENDER_NAME', cpf: 'DO_NOT_RENDER_CPF', email: 'DO_NOT_RENDER_EMAIL', telefone: 'DO_NOT_RENDER_PHONE' },
    { id: 'consulta_OTHER_PRIVATE_ID', atividade: 'Trilha', data: '2026-12-20', horario: '11:00', participantes: 2, valor: 80, status: 'pending' },
  ] }]);
  try {
    await f.cpf('52998224725'); await f.submit();
    assert.equal(f.tree.root.findAllByType('article').length, 2);
    assert.match(f.text, /2 reservas encontradas/);
    assert.match(f.text, /Brunch/); assert.match(f.text, /Trilha/);
    assert.match(f.text, /19\/12\/2026/); assert.match(f.text, /09:00/);
    assert.match(f.text, /320,00/); assert.match(f.text, /Confirmada/); assert.match(f.text, /Aguardando pagamento/);
    assert.doesNotMatch(f.text, /DO_NOT_RENDER|PRIVATE_ID|Código da reserva|E-mail:|Telefone:|Nome:/);
    await f.cpf('123');
    assert.equal(f.tree.root.findAllByType('article').length, 0);
  } finally { await f.close(); }
});

test('empty results offer another CPF search without asking for a code', async () => {
  const f = await fixture([{ reservas: [] }]);
  try {
    await f.cpf('52998224725'); await f.submit();
    assert.match(f.text, /Nenhuma reserva encontrada/);
    assert.match(f.text, /para este CPF/);
    assert.doesNotMatch(f.text, /código/i);
    await f.click('Tentar novamente');
    assert.doesNotMatch(f.text, /Nenhuma reserva encontrada/);
  } finally { await f.close(); }
});

test('API errors are visible and a later CPF-only retry succeeds', async () => {
  const f = await fixture([{ status: 429, data: { error: 'Aguarde um instante e tente novamente.' } }, { reservas: [] }]);
  const previousError = console.error;
  try {
    console.error = () => {};
    await f.cpf('52998224725'); await f.submit();
    assert.match(f.tree.root.findByProps({ role: 'alert' }).props.children, /Aguarde um instante/);
    await f.submit();
    assert.equal(f.calls.length, 2);
    assert.ok(f.calls.every(call => Object.keys(call.payload).join() === 'cpf'));
    assert.equal(f.tree.root.findAllByProps({ role: 'alert' }).length, 0);
    assert.match(f.text, /Nenhuma reserva encontrada/);
  } finally { console.error = previousError; await f.close(); }
});

test('pending lookup keeps the CPF and submit controls disabled until completion', async () => {
  let resolve;
  const f = await fixture([() => new Promise(done => { resolve = done; })]);
  try {
    await f.cpf('52998224725');
    let pending;
    await runtime.act(async () => { pending = f.tree.root.findByType('form').props.onSubmit({ preventDefault() {} }); await flush(); });
    assert.equal(f.tree.root.findByProps({ id: 'cpf-consulta' }).props.disabled, true);
    assert.equal(f.tree.root.findAllByType('button').find(button => button.props.type === 'submit').props.disabled, true);
    assert.match(f.text, /Consultando/);
    await runtime.act(async () => { resolve(json({ reservas: [] })); await pending; await flush(); });
    assert.equal(f.tree.root.findByProps({ id: 'cpf-consulta' }).props.disabled, false);
  } finally { await f.close(); }
});
