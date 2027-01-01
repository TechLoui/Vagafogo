const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('../node_modules/typescript');
const dayjs = require('../node_modules/dayjs');
const source = fs.readFileSync(require('node:path').join(__dirname, '../src/components/AdminDashboard.tsx'), 'utf8');
const tree = ts.createSourceFile('admin.tsx', source, 99, true, 4);
let handler;
function visit(node) {
  if (ts.isVariableDeclaration(node) && node.name.getText(tree) === 'handleRemarcarReservaEmEdicao') handler = node.initializer.getText(tree);
  ts.forEachChild(node, visit);
}
visit(tree);
assert.ok(handler);
function fixture(overrides = {}) {
  const calls = [], feedback = [], closed = [];
  const original = { id: 'existing', data: '2099-01-01', horario: '09:00', valor: 520, formaPagamento: 'PIX', status: 'pago', bookingRevision: 7 };
  const context = {
    dayjs, Error, isEditingReserva: true, editReserva: { ...original, data: '2099-01-02', horario: '11:00' },
    salvandoRemarcacao: false, reservaSaveLockRef: { current: false }, normalizarDataReserva: (value) => value,
    requerHorarioEspecificoEmEdicao: true, horariosDisponiveisPacotesEmEdicao: ['09:00', '11:00'],
    setFeedback: (value) => feedback.push(value), setSalvandoRemarcacao() {},
    salvarReservaPelaApi: async (...args) => { calls.push(args); return { id: 'existing', bookingRevision: 8 }; },
    setModalReserva: (value) => closed.push(value), setEditReserva() {}, setReservaOriginalEmEdicao() {}, ...overrides,
  };
  return { run: vm.runInNewContext(ts.transpile('(' + handler + ')'), context), context, calls, feedback, closed };
}
test('reschedule sends the same reservation to the capacity API with its revision, without rewriting financial fields', async () => {
  const f = fixture(); await f.run();
  assert.equal(f.calls.length, 1);
  const [id, payload, create, revision, agenda] = f.calls[0];
  assert.equal(id, 'existing'); assert.equal(create, false); assert.equal(revision, 7); assert.equal(agenda, true);
  assert.equal(JSON.stringify(payload), JSON.stringify({ data: '2099-01-02', horario: '11:00' }));
  assert.equal(f.closed.at(-1), false); assert.equal(f.context.reservaSaveLockRef.current, false);
});
test('a server capacity rejection keeps the form open and displays the exact actionable message', async () => {
  const f = fixture({ salvarReservaPelaApi: async () => { throw new Error('Restam 0 vagas. Escolha outro horário.'); } });
  await f.run(); assert.equal(f.closed.length, 0); assert.equal(f.feedback.at(-1).message, 'Restam 0 vagas. Escolha outro horário.');
  assert.equal(f.context.reservaSaveLockRef.current, false);
});
test('an invalid slot is rejected without calling the API', async () => {
  const f = fixture({ horariosDisponiveisPacotesEmEdicao: [] }); await f.run(); assert.equal(f.calls.length, 0);
});
test('a second click cannot start a second simultaneous reschedule', async () => {
  let release, calls = 0;
  const gate = new Promise((resolve) => { release = resolve; });
  const f = fixture({ salvarReservaPelaApi: async () => { calls++; await gate; return { id: 'existing' }; } });
  const first = f.run(); await f.run(); assert.equal(calls, 1); release(); await first;
  assert.equal(f.context.reservaSaveLockRef.current, false);
});
