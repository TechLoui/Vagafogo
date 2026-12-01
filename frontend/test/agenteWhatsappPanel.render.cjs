// Opt-in real-component regression: node --test frontend/test/agenteWhatsappPanel.render.cjs
// Uses the same matching react-test-renderer installation as affiliateAccess.render.cjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { createRequire } = Module;
const frontend = path.resolve(__dirname, '..');
const projectRequire = createRequire(path.join(frontend, 'package.json'));
const React = projectRequire('react');
const sourcePath = path.join(frontend, 'src/pages/Agente.tsx');
let rendererPath = process.env.VAGAFOGO_REACT_TEST_RENDERER;
if (!rendererPath) {
  try { rendererPath = projectRequire.resolve('react-test-renderer'); }
  catch { rendererPath = path.join(process.env.LOCALAPPDATA || '', 'Temp/vagafogo-access-render-tests-2026-11-25/node_modules/react-test-renderer/index.js'); }
}
assert.equal(createRequire(rendererPath)('./package.json').version, projectRequire('react/package.json').version);
let runtime;
const originalFetch = global.fetch, originalWindow = global.window, originalAct = global.IS_REACT_ACT_ENVIRONMENT;
const timers = new Map();
const initialHandles = new Set(process._getActiveHandles());
let timerId = 0;
const textOf = (value) => typeof value === 'string' || typeof value === 'number' ? String(value)
  : Array.isArray(value) ? value.map(textOf).join('') : value?.children ? textOf(value.children) : '';
const flush = async () => { await new Promise(setImmediate); await new Promise(setImmediate); };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

test.before(async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  global.window = { setTimeout(callback, delay) { const id = ++timerId; timers.set(id, { callback, delay }); return id; }, clearTimeout(id) { timers.delete(id); } };
  const build = await projectRequire('esbuild').build({
    stdin: { contents: `export {act,create} from ${JSON.stringify(rendererPath)}; export {WhatsappPanel} from ${JSON.stringify(sourcePath)};`, resolveDir: frontend, loader: 'tsx' },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    loader: { '.css': 'empty', '.jpg': 'dataurl' }, define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': JSON.stringify({ VITE_API_BASE: 'http://local-fixture.invalid' }) },
    plugins: [{ name: 'isolated-whatsapp-panel', setup(builder) {
      builder.onResolve({ filter: /^react(?:\/.*)?$/ }, (args) => ({ path: projectRequire.resolve(args.path) }));
      builder.onResolve({ filter: /\/firebase$/ }, () => ({ path: 'firebase', namespace: 'fixture' }));
      builder.onResolve({ filter: /^firebase\/(auth|firestore)$/ }, (args) => ({ path: args.path, namespace: 'fixture' }));
      builder.onResolve({ filter: /^react-router-dom$/ }, () => ({ path: 'router', namespace: 'fixture' }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: args.path === 'firebase'
        ? `export const auth={currentUser:{getIdToken:async()=>"test-only"}};export const db={};`
        : args.path === 'firebase/auth' ? `export const signOut=async()=>{};`
          : args.path === 'firebase/firestore' ? `export const collection=()=>({});export const onSnapshot=()=>()=>{};`
            : `export const useNavigate=()=>()=>{};`, loader: 'js' }));
      builder.onLoad({ filter: /[\\/]pages[\\/]Agente\.tsx$/ }, () => ({ contents: fs.readFileSync(sourcePath, 'utf8') + '\nexport { WhatsappPanel };', loader: 'tsx' }));
    } }],
  });
  const loaded = new Module(sourcePath);
  loaded.filename = sourcePath; loaded.paths = Module._nodeModulePaths(frontend);
  loaded._compile(build.outputFiles[0].text, sourcePath);
  runtime = loaded.exports;
});
test.after(() => {
  global.fetch = originalFetch; global.window = originalWindow; global.IS_REACT_ACT_ENVIRONMENT = originalAct; timers.clear();
  projectRequire('esbuild').stop();
  for (const handle of process._getActiveHandles()) if (!initialHandles.has(handle) && handle.constructor?.name === 'MessagePort') handle.unref();
});

async function fixture(responses, initialStatus = {}) {
  timers.clear();
  const calls = [], notices = [], errors = [];
  let reloads = 0, status = initialStatus, tree;
  global.fetch = async (url, options) => {
    calls.push({ path: new URL(url).pathname, method: options.method || 'GET', signal: options.signal });
    const response = responses.shift();
    if (!response) throw new Error('Unexpected fixture request');
    return typeof response === 'function' ? response() : json(response.data ?? response, response.httpStatus || 200);
  };
  const element = () => React.createElement(runtime.WhatsappPanel, { status, onReload: async () => { reloads++; }, onMessage: (value) => notices.push(value), onError: (value) => errors.push(value) });
  await runtime.act(async () => { tree = runtime.create(element()); await flush(); });
  return {
    calls, notices, errors,
    get text() { return textOf(tree.toJSON()).replace(/\s+/g, ' '); },
    get tree() { return tree; },
    get reloads() { return reloads; },
    async click(label, twice = false) { const button = tree.root.findAllByType('button').find((item) => textOf(item.props.children).trim() === label); assert.ok(button, `Button ${label}`); await runtime.act(async () => { button.props.onClick(); if (twice) button.props.onClick(); await flush(); }); },
    async nextTimer() { const entry = timers.entries().next().value; assert.ok(entry, 'Expected pending timer'); timers.delete(entry[0]); await runtime.act(async () => { entry[1].callback(); await flush(); }); return entry[1].delay; },
    async update(next) { status = next; await runtime.act(async () => { tree.update(element()); await flush(); }); },
    async settle() { await runtime.act(async () => { await flush(); }); },
    async close() { await runtime.act(async () => { tree.unmount(); await flush(); }); },
  };
}

test('ready200 with initially disconnected props finishes without stale-status timeout', async () => {
  const f = await fixture([{ ready: true, connected: true }], { ready: false });
  try { await f.click('Conectar por QR Code'); assert.equal(f.calls.length, 1); assert.equal(f.reloads, 1); assert.deepEqual(f.notices, ['WhatsApp reconectado com sucesso.']); assert.equal(f.errors.length, 0); assert.equal(timers.size, 0); assert.equal(f.tree.root.findAllByType('img').length, 0); }
  finally { await f.close(); }
});

test('pending202 shows backend state/message/405 diagnosis and respects retry before recovery', async () => {
  const f = await fixture([{ httpStatus: 202, data: { state: 'backoff', lastError: { message: 'Connection failure', statusCode: 405 }, retryAfterMs: 5000, message: 'Aguardando nova tentativa do gateway.' } }, { connected: true }]);
  try { await f.click('Conectar por QR Code'); assert.match(f.text, /Aguardando nova tentativa/); assert.match(f.text, /backoff/); assert.match(f.text, /405/); assert.match(f.text, /Nova consulta em 5s/); assert.equal(await f.nextTimer(), 5000); assert.equal(f.errors.length, 0); assert.equal(f.notices.length, 1); }
  finally { await f.close(); }
});

test('normal QR is preserved, then cleared when refreshed parent status becomes ready', async () => {
  const f = await fixture([{ qrCode: 'data:image/png;base64,fixture' }]);
  try { await f.click('Conectar por QR Code'); assert.equal(f.tree.root.findByType('img').props.src, 'data:image/png;base64,fixture'); await f.update({ ready: true }); assert.equal(f.tree.root.findAllByType('img').length, 0); assert.deepEqual(f.notices, ['WhatsApp reconectado com sucesso.']); assert.equal(f.errors.length, 0); }
  finally { await f.close(); }
});

test('double-click shares one request; cancel ignores a late QR even if transport ignores abort', async () => {
  let resolve;
  const f = await fixture([() => new Promise((done) => { resolve = done; })]);
  try { await f.click('Conectar por QR Code', true); assert.equal(f.calls.length, 1); await f.click('Cancelar consulta'); assert.equal(f.calls[0].signal.aborted, true); resolve(json({ qrCode: 'late-qr' })); await f.settle(); assert.equal(f.tree.root.findAllByType('img').length, 0); assert.equal(f.errors.length, 0); assert.equal(f.notices.length, 0); assert.ok(f.calls.every((call) => call.path === '/crm/agente/qrcode')); }
  finally { await f.close(); }
});

test('unmount aborts pending work and suppresses late callbacks', async () => {
  let resolve;
  const f = await fixture([() => new Promise((done) => { resolve = done; })]);
  await f.click('Conectar por QR Code'); await f.close();
  assert.equal(f.calls[0].signal.aborted, true); resolve(json({ ready: true })); await f.settle();
  assert.equal(f.reloads, 0); assert.equal(f.notices.length, 0); assert.equal(f.errors.length, 0);
});

test('disconnect is only sent after an explicit click, never by pending/405 handling', async () => {
  const f = await fixture([{}], { ready: true });
  try { assert.equal(f.calls.length, 0); await f.click('Desconectar'); assert.equal(f.calls.length, 1); assert.equal(f.calls[0].path, '/crm/agente/logout'); assert.equal(f.calls[0].method, 'POST'); assert.deepEqual(f.notices, ['WhatsApp desconectado.']); }
  finally { await f.close(); }
});

test('a pending window ending without QR remains informational and never resets auth', async () => {
  const f = await fixture(Array.from({ length: 20 }, () => ({ httpStatus: 202, data: { state: 'recovering', retryAfterMs: 500, message: 'Reconectando sem QR.' } })));
  try { await f.click('Conectar por QR Code'); for (let index = 0; index < 20; index++) await f.nextTimer(); assert.match(f.text, /conexão ainda está em preparação/); assert.equal(f.errors.length, 0); assert.ok(f.calls.every((call) => call.path === '/crm/agente/qrcode')); await f.update({ ready: true }); assert.equal(f.notices.length, 1); }
  finally { await f.close(); }
});
