// Opt-in offline real-component regression: node --test frontend/test/referralBookingChat.render.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const frontend = path.resolve(__dirname, '..');
const projectRequire = Module.createRequire(path.join(frontend, 'package.json'));
const esbuild = projectRequire('esbuild');
let rendererPath = process.env.VAGAFOGO_REACT_TEST_RENDERER;
if (!rendererPath) {
  try { rendererPath = projectRequire.resolve('react-test-renderer'); }
  catch { rendererPath = path.join(process.env.LOCALAPPDATA || '', 'Temp/vagafogo-access-render-tests-2026-11-25/node_modules/react-test-renderer/index.js'); }
}
assert.equal(Module.createRequire(rendererPath)('./package.json').version, projectRequire('react/package.json').version);
let runtime;
const initialHandles = new Set(process._getActiveHandles());
test.before(async () => {
  const built = await esbuild.build({
    stdin: { resolveDir: frontend, loader: 'tsx', contents: `
      export * as React from 'react';
      export {act,create} from ${JSON.stringify(rendererPath)};
      export {createMemoryRouter,RouterProvider,Outlet} from 'react-router-dom';
      export {Reserva} from './src/pages/Reserva';
      export {AgencyReferral} from './src/pages/AgencyReferral';
      export {SiteChatWidget} from './src/components/SiteChatWidget';
      export {prepareAffiliateReferral,clearAffiliateReferral} from './src/features/affiliateReferral';
    ` },
    bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"', 'import.meta.env': '{}' },
    plugins: [{ name: 'referral-chat-offline', setup(builder) {
      builder.onResolve({ filter: /^react(?:-dom)?(?:\/.*)?$/ }, (args) => ({ path: projectRequire.resolve(args.path) }));
      builder.onResolve({ filter: /(?:BookingSection|SiteBookingForm|agentCheckout|\/Seo|\/NotFound)$/ }, (args) => ({ path: path.basename(args.path), namespace: 'fixture' }));
      builder.onResolve({ filter: /\.(?:css|jpg|jpeg|png|webp)$/ }, () => ({ path: 'asset', namespace: 'fixture' }));
      builder.onResolve({ filter: /firebase/ }, () => ({ errors: [{ text: 'Firebase is forbidden in this regression' }] }));
      builder.onLoad({ filter: /.*/, namespace: 'fixture' }, ({ path: name }) => ({ loader: 'tsx', resolveDir: frontend, contents:
        name === 'BookingSection' ? 'export const BookingSection=()=> <div data-booking-form="true"/>;'
          : name === 'SiteBookingForm' ? 'export const SiteBookingForm=()=> null;'
            : name === 'agentCheckout' ? 'export const carregarCheckoutAgente=async()=>{throw Error("Synthetic unavailable handoff");};'
              : name === 'Seo' ? 'export const Seo=()=> null;'
                : name === 'NotFound' ? 'export const NotFound=()=> <main>Not found</main>;'
                  : 'export default "synthetic-asset";' }));
    } }],
  });
  const compiled = new Module(path.join(__dirname, '.referral-chat-memory.cjs'), module);
  compiled.filename = path.join(__dirname, '.referral-chat-memory.cjs');
  compiled.paths = Module._nodeModulePaths(frontend);
  compiled._compile(built.outputFiles[0].text, compiled.filename);
  runtime = compiled.exports;
});
test.after(() => {
  esbuild.stop();
  for (const handle of process._getActiveHandles()) {
    if (!initialHandles.has(handle) && handle.constructor?.name === 'MessagePort') handle.unref();
  }
});
const TOKEN = 'R'.repeat(43);
const reference = (extra = {}) => ({ contextToken: 'C'.repeat(43), expiresAt: '2099-01-01T00:00:00Z', partnerName: 'Synthetic seller', agencyName: 'Synthetic agency', ...extra });
const response = (body, status = 200) => ({ ok: status >= 200 && status < 300, json: async () => body });
const storage = () => { const values = new Map(); return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key) }; };
const headerButton = (view) => view.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'Abrir Fale Conosco com a Jatobá');
const launcher = (view) => view.root.findAll((node) => node.type === 'button' && node.props['aria-label'] === 'Abrir atendimento com a Jatobá');
const footerLink = (view) => view.root.findAll((node) => node.type === 'a' && node.props.href === '/?atendimento=1');

async function render(t, href, handler = () => { throw Error('Unexpected referral request'); }, width = 390) {
  const previous = Object.fromEntries(['window', 'document', 'localStorage', 'requestAnimationFrame', 'cancelAnimationFrame', 'IS_REACT_ACT_ENVIRONMENT'].map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const events = new EventTarget(), sessionStorage = storage(), localStorage = storage();
  const browser = { location: new URL('https://vagafogo.com.br/'), innerWidth: width, innerHeight: 844, sessionStorage,
    addEventListener: events.addEventListener.bind(events), removeEventListener: events.removeEventListener.bind(events), dispatchEvent: events.dispatchEvent.bind(events),
    matchMedia: () => ({ matches: width < 640 }),
    setTimeout: (...args) => { const timer = setTimeout(...args); timer.unref(); return timer; }, clearTimeout, setInterval, clearInterval,
    history: { state: {}, replaceState(_state, _title, value) { browser.location = new URL(value, browser.location); } },
  };
  const globals = { window: browser, document: { body: { style: { overflow: '' } } }, localStorage,
    requestAnimationFrame: (callback) => { callback(0); return 1; }, cancelAnimationFrame() {}, IS_REACT_ACT_ENVIRONMENT: true };
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  runtime.clearAffiliateReferral();
  browser.location = new URL(href, browser.location);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const pathname = new URL(url).pathname;
    assert.ok(['/api/affiliates/public/resolve', '/api/affiliates/public/resolve-slug'].includes(pathname), 'All non-fixture network access is forbidden');
    const call = { path: pathname, body: JSON.parse(init.body) }; calls.push(call);
    return handler(call);
  });
  const originalError = console.error;
  t.mock.method(console, 'error', (...args) => {
    if (typeof args[0] === 'string' && args[0].startsWith('react-test-renderer is deprecated')) return;
    originalError(...args);
  });
  const { React, Outlet, RouterProvider, SiteChatWidget, Reserva, AgencyReferral } = runtime;
  function Layout() { return React.createElement(React.Fragment, null, React.createElement(Outlet), React.createElement(SiteChatWidget)); }
  const router = runtime.createMemoryRouter([{ element: React.createElement(Layout), children: [
    { path: '/reservar', element: React.createElement(Reserva) },
    ...['/', '/brunch', '/CRM', '/admin'].map((path) => ({ path, element: React.createElement('main', null, 'General site') })),
    { path: '/:agencySlug', element: React.createElement(AgencyReferral) },
  ] }], { initialEntries: [href] });
  let view;
  await runtime.act(async () => { view = runtime.create(React.createElement(RouterProvider, { router })); });
  t.after(async () => {
    await runtime.act(async () => { view.unmount(); router.dispose(); runtime.clearAffiliateReferral(); });
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { view, calls, browser, navigate: async (value) => {
    browser.location = new URL(value, browser.location);
    await runtime.act(async () => { await router.navigate(value); });
  } };
}

for (const [name, extra] of [['agency seller', {}], ['independent partner', { agencyName: null }]]) {
  test(`the real booking header, footer and floating chat are absent for a validated ${name} link`, async (t) => {
    const { view, calls } = await render(t, '/reservar?ref=' + TOKEN, () => response(reference(extra)));
    assert.equal(headerButton(view).length, 0);
    assert.equal(footerLink(view).length, 0);
    assert.equal(launcher(view).length, 0);
    assert.equal(view.root.findAllByProps({ 'data-booking-form': 'true' }).length, 1);
    assert.equal(calls.length, 1, 'The shared referral resolver deduplicates both contact surfaces');
  });
}

test('the real official-agency slug form has no chat at desktop width', async (t) => {
  const { view, calls } = await render(t, '/synthetic-agency', () => response(reference({ agencySlug: 'synthetic-agency', referralToken: TOKEN, partnerName: null })), 1440);
  assert.equal(headerButton(view).length, 0);
  assert.equal(footerLink(view).length, 0);
  assert.equal(launcher(view).length, 0);
  assert.equal(view.root.findAllByProps({ 'data-booking-form': 'true' }).length, 1);
  assert.equal(calls[0].path, '/api/affiliates/public/resolve-slug');
});

test('normal reservations, invalid/expired references and an unavailable official link retain the general chat', async (t) => {
  for (const [href, reply] of [
    ['/reservar', null], ['/reservar?ref=invalid', null],
    ['/reservar?ref=' + TOKEN, response(reference({ expiresAt: '2000-01-01T00:00:00Z' }))],
    ['/missing-agency', response({}, 404)],
  ]) {
    await t.test(href, async (sub) => {
      const { view } = await render(sub, href, () => reply);
      if (href.startsWith('/reservar')) {
        assert.equal(headerButton(view).length, 1);
        assert.equal(footerLink(view).length, 1);
        await runtime.act(async () => { headerButton(view)[0].props.onClick(); });
        assert.equal(view.root.findAllByProps({ 'aria-label': 'Atendimento com a Jatobá' }).length, 1);
      } else assert.equal(launcher(view).length, 1);
    });
  }
});

test('referral navigation closes an already-open mobile chat, restores scrolling and keeps chat available on the general site', async (t) => {
  const { view, browser, navigate } = await render(t, '/', () => response(reference()));
  await runtime.act(async () => { launcher(view)[0].props.onClick(); });
  assert.equal(document.body.style.overflow, 'hidden');
  await navigate('/reservar?ref=' + TOKEN);
  assert.equal(launcher(view).length, 0);
  assert.equal(view.root.findAllByProps({ 'aria-label': 'Atendimento com a Jatobá' }).length, 0);
  assert.equal(document.body.style.overflow, '');
  await runtime.act(async () => { browser.dispatchEvent(new Event('vagafogo:open-chat')); });
  assert.equal(document.body.style.overflow, '', 'A global open-chat event cannot reopen the hidden form chat');
  await navigate('/');
  assert.equal(launcher(view).length, 1, 'Attribution must not hide chat across the whole site');
  await navigate('/reservar');
  assert.equal(launcher(view).length, 0, 'A valid referral continues through the generic booking URL');
  await navigate('/CRM');
  assert.equal(launcher(view).length, 0, 'The existing CRM visibility rule stays intact');
  await navigate('/brunch');
  assert.equal(launcher(view).length, 1);
});

test('retrying the referral on the same URL updates both surfaces without a reload', async (t) => {
  let available = false;
  const { view } = await render(t, '/reservar?ref=' + TOKEN, () => available ? response(reference()) : response({}, 503));
  assert.equal(headerButton(view).length, 1);
  available = true;
  await runtime.act(async () => { await runtime.prepareAffiliateReferral(); });
  assert.equal(headerButton(view).length, 0);
  assert.equal(launcher(view).length, 0);
  await runtime.act(async () => { runtime.clearAffiliateReferral(); });
  assert.equal(headerButton(view).length, 1);
  assert.equal(footerLink(view).length, 1);
});

test('a plausible referral does not flash contact controls while validation is pending', async (t) => {
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const { view } = await render(t, '/reservar?ref=' + TOKEN, () => pending);
  assert.equal(headerButton(view).length, 0);
  assert.equal(footerLink(view).length, 0);
  assert.equal(launcher(view).length, 0);
  await runtime.act(async () => { finish(response(reference())); });
  assert.equal(headerButton(view).length, 0);
  assert.equal(footerLink(view).length, 0);
});
