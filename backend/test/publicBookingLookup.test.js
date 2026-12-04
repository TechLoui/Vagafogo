const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const domain = require('../dist/services/publicBookingData');
const { createAffiliateFirestore } = require('./helpers/affiliateFirestore');
const source = fs.readFileSync(path.join(__dirname, '../src/server/index.ts'), 'utf8');

function endpoint({ initial = {}, unavailable = false } = {}) {
  const fixture = createAffiliateFirestore(initial);
  const rateStart = source.indexOf('const consumeSiteChatRateLimit =');
  const rateEnd = source.indexOf('\n};', rateStart) + '\n};'.length;
  const routeStart = source.indexOf("app.post('/api/public/reservations/lookup'");
  const routeEnd = source.indexOf('// Canal publico do chat do site.', routeStart);
  assert.ok(rateStart >= 0 && rateEnd > rateStart && routeStart >= 0 && routeEnd > routeStart);
  let handler, now = Date.parse('2026-12-04T12:00:00Z'), calls = 0;
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({
    Date: Clock, Map, cpfConsultaValido: domain.cpfConsultaValido, normalizarCpfConsulta: domain.normalizarCpfConsulta,
    consultarReservasPublicasTitular: async (cpf) => { calls++; if (unavailable) throw new Error('SECRET FIREBASE CONFIG'); return domain.consultarReservasPublicasTitular(cpf, fixture.db); },
    app: { post(route, callback) { assert.equal(route, '/api/public/reservations/lookup'); handler = callback; } },
  });
  // Execute the actual route and existing rate limiter without booting the server, cron or any remote SDK.
  const compiled = ts.transpileModule('const siteChatWindows = new Map(); let siteChatRateChecks = 0;\n'
    + source.slice(rateStart, rateEnd) + '\n' + source.slice(routeStart, routeEnd), { compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS } }).outputText;
  vm.runInContext(compiled, context);
  const request = async (body, ip = 'local-test-ip') => {
    let status = 200, payload; const headers = {};
    const res = { set(key, value) { headers[key] = value; return this; }, status(value) { status = value; return this; }, json(value) { payload = value; return this; } };
    await handler({ body, ip }, res);
    return { status, headers, body: JSON.parse(JSON.stringify(payload)) };
  };
  return { request, calls: () => calls, advance: (ms) => { now += ms; } };
}

test('actual public lookup route accepts CPF alone, ignores a stale code and exposes only the minimal display DTO', async () => {
  const f = endpoint({ initial: {
    'reservas/52cddcbf-3cbd-4323-ad19-ac47d40dbca0': { cpf: '529.982.247-25', nome: 'SECRET PERSON', telefone: 'SECRET PHONE', email: 'SECRET EMAIL',
      atividade: 'Brunch', data: '2026-12-05', horario: '13:00', participantes: 2, valor: 100, status: 'aguardando', asaasPaymentId: 'pay_SECRET', codigo: 'SECRET CODE' },
  } });
  const first = await f.request({ cpf: '52998224725' });
  assert.equal(first.status, 200); assert.equal(first.headers['Cache-Control'], 'no-store'); assert.equal(first.body.reservas.length, 1);
  assert.equal(first.body.reservas[0].atividade, 'Brunch'); assert.match(first.body.reservas[0].id, /^consulta_[a-f0-9]{24}$/);
  assert.doesNotMatch(JSON.stringify(first.body), /SECRET|52cddcbf|cpf|email|telefone|asaasPaymentId|codigo/);
  assert.deepEqual((await f.request({ cpf: '529.982.247-25', codigo: 'legacy-stale-code' })).body, first.body);
});

test('invalid CPF fails before any query and valid CPF without records returns the same empty envelope', async () => {
  const f = endpoint();
  for (const cpf of [undefined, '11111111111', '52998224724', { cpf: '52998224725' }, '52998224725/arbitrary-path']) {
    const result = await f.request({ cpf }); assert.equal(result.status, 400); assert.equal(result.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(result.body.error, /código/i);
  }
  assert.equal(f.calls(), 0);
  assert.deepEqual((await f.request({ cpf: '52998224725' })).body, { reservas: [] });
});

test('existing twelve lookups per ten minutes by IP remain enforced and recover only after the window', async () => {
  const f = endpoint();
  for (let index = 0; index < 12; index++) assert.equal((await f.request({ cpf: '52998224725' })).status, 200);
  const blocked = await f.request({ cpf: '52998224725' }); assert.equal(blocked.status, 429); assert.equal(blocked.headers['Cache-Control'], 'no-store');
  assert.equal(f.calls(), 12);
  assert.equal((await f.request({ cpf: '52998224725' }, 'other-local-ip')).status, 200);
  f.advance(10 * 60 * 1000 - 1); assert.equal((await f.request({ cpf: '52998224725' })).status, 429);
  f.advance(1); assert.equal((await f.request({ cpf: '52998224725' })).status, 200);
});

test('dependency failure exposes a generic no-store 503 without database configuration or partial results', async () => {
  const result = await endpoint({ unavailable: true }).request({ cpf: '52998224725' });
  assert.equal(result.status, 503); assert.equal(result.headers['Cache-Control'], 'no-store');
  assert.equal('reservas' in result.body, false); assert.doesNotMatch(JSON.stringify(result.body), /SECRET|FIREBASE|config/i);
});
