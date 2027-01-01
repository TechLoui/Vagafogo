const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');
function fixture() {
  const listeners = [], results = [], errors = [], exports = {};
  const firestore = {
    collection: () => ({}), query: (_, ...filters) => filters, where: (...args) => args,
    Timestamp: { fromDate: (date) => date },
    onSnapshot: (request, next, fail) => { const listener = { request, next, fail, stopped: false }; listeners.push(listener); return () => { listener.stopped = true; }; },
  };
  const source = fs.readFileSync(path.join(__dirname, '../src/utils/observarReservasDia.ts'), 'utf8');
  vm.runInNewContext(ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: () => firestore, Date, Intl, Map, Set });
  const stop = exports.observarReservasDia({}, '2099-01-02', (items, added) => results.push({ items, added }), (error) => errors.push(error));
  const feed = (index, records) => listeners[index].next({ docs: records.map(([id, data]) => ({ id, data: () => data })) });
  return { listeners, results, errors, stop, feed };
}

test('agenda waits for all date formats, deduplicates IDs and honors the preferred date field', () => {
  const f = fixture();
  const booking = ['same', { data: '2099-01-02', Data: '02/01/2099', nome: 'Visitor', status: 'pago' }];
  f.feed(0, [booking]);
  assert.equal(f.results.length, 0);
  f.feed(1, [['timestamp', { data: { toDate: () => new Date('2099-01-03T01:00:00Z') }, status: 'pago' }]]);
  f.feed(2, []); f.feed(3, [booking, ['other-day', { data: '2099-01-03', Data: '02/01/2099' }]]); f.feed(4, []);
  f.feed(5, [['br', { Data: '02/01/2099', Nome: 'Legacy', Status: 'pago', Horario: '11:00' }]]);
  const result = f.results.at(-1);
  assert.equal(result.items.length, 3); assert.equal(result.added.length, 0);
  assert.equal(result.items.find((item) => item.id === 'br').nome, 'Legacy');
  assert.equal(result.items.find((item) => item.id === 'timestamp').data, '2099-01-02');
  assert.equal(f.listeners[1].request[0][2].toISOString(), '2099-01-02T03:00:00.000Z');
  f.stop(); assert.ok(f.listeners.every((listener) => listener.stopped));
});

test('failed reads never publish an incomplete empty agenda', () => {
  const f = fixture(); for (let i = 0; i < 5; i++) f.feed(i, []);
  f.listeners[5].fail(new Error('unavailable'));
  assert.equal(f.results.length, 0); assert.equal(f.errors.length, 1);
});

test('new reservation notifications are deduplicated across overlapping query snapshots', () => {
  const f = fixture(); for (let i = 0; i < 6; i++) f.feed(i, []);
  const booking = ['new', { data: '2099-01-02', Data: '2099-01-02', status: 'pago' }];
  f.feed(0, [booking]); assert.equal(f.results.at(-1).added.length, 1);
  f.feed(3, [booking]); assert.equal(f.results.at(-1).added.length, 0);
  f.listeners[2].fail(new Error('offline')); assert.equal(f.results.at(-1).items.length, 1);
});
