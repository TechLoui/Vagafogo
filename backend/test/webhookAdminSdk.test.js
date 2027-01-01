const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const { Firestore, FieldValue, Timestamp: AdminTimestamp } = require('firebase-admin/firestore');
const { deleteField, Timestamp: WebTimestamp } = require('firebase/firestore');
const { normalizarStatusReserva, reservaEstaConfirmada } = require('../dist/services/reservaStatus');
const { ReservationCapacityError } = require('../dist/services/reservationCapacity');

const source = fs.readFileSync(path.join(__dirname, '../src/server/webhook.ts'), 'utf8');
const functionStart = source.indexOf('export async function processarWebhookPagamento(');
const functionEnd = source.indexOf('\nconst delay =', functionStart);
const filterStart = source.indexOf('function shouldProcess(');
const filterEnd = source.indexOf('\nexport default router', filterStart);
assert.ok(functionStart >= 0 && functionEnd > functionStart && filterStart > functionEnd && filterEnd > filterStart);
const compiled = ts.transpileModule(source.slice(functionStart, functionEnd) + '\n' + source.slice(filterStart, filterEnd), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;
// Instantiation and batch.update validation are entirely local. No commit,
// transaction RPC, Firebase application, credentials or service is initialized.
const validator = new Firestore({ projectId: 'local-webhook-sdk-validation' });
const validatePatch = (patch) => validator.batch().update(validator.doc('reservas/local-synthetic'), patch);
const event = { event: 'PAYMENT_RECEIVED', payment: { id: 'pay_local', externalReference: 'local-synthetic', billingType: 'PIX', status: 'RECEIVED', value: 100 } };

function fixture({ admin = true, paymentDate, removeDateAfterWebRead = false } = {}) {
  let raw = { status: 'aguardando', confirmada: false, valor: 100, asaasPaymentId: 'pay_local',
    expiraEmLimpeza: AdminTimestamp.fromMillis(1700000000000), ...(paymentDate ? { dataPagamento: paymentDate } : {}) };
  const state = { adminWrites: [], webWrites: [], retentionCalls: 0, remoteCalls: 0, capacityChecks: 0 };
  const apply = (patch) => {
    raw = { ...raw, ...patch }; delete raw.expiraEmLimpeza;
  };
  const reference = { path: 'reservas/local-synthetic' };
  const dayReference = { path: 'disponibilidade/local-synthetic' };
  const adminDb = { collection(name) { assert.equal(name, 'reservas'); return { doc(id) { assert.equal(id, 'local-synthetic'); return reference; } }; },
    async runTransaction(callback) {
      const writes = [];
      const result = await callback({
        async get(ref) { assert.equal(ref, reference); return { exists: true, data: () => ({ ...raw }) }; },
        update(ref, patch) {
          assert.equal(ref, reference); validatePatch(patch); // Real Admin SDK validator; deliberately never committed.
          state.adminWrites.push(patch); writes.push(patch);
        },
        set(ref, patch) { assert.equal(ref, dayReference); validatePatch(patch); },
      });
      writes.forEach(apply); return result;
    } };
  const context = vm.createContext({
    exports: {}, Date, console: { log() {}, warn() {}, error() {} }, Math, String, Number, Error,
    db: {}, AdminFieldValue: FieldValue, normalizarStatusReserva, reservaEstaConfirmada, ReservationCapacityError,
    referenciaPdvValida: () => false, sinalizarPagamentoFiscal() {},
    async conferirCapacidadeNaTransacao(_db, _tx, id) {
      assert.equal(id, 'local-synthetic'); state.capacityChecks++; return dayReference;
    },
    doc(_db, name, id) { assert.equal(name, 'reservas'); assert.equal(id, 'local-synthetic'); return reference; },
    async getDoc() {
      const snapshot = { ...raw, ...(raw.dataPagamento instanceof AdminTimestamp ? { dataPagamento: WebTimestamp.fromMillis(raw.dataPagamento.toMillis()) } : {}) };
      if (removeDateAfterWebRead) delete raw.dataPagamento;
      return { exists: () => true, data: () => snapshot };
    },
    async updateDoc(ref, patch) {
      assert.equal(ref, reference); state.webWrites.push(patch); apply(patch);
    },
    obterFirestoreAdmin: () => admin ? adminDb : null,
    obterCamposRetencaoReservaNaAtualizacao() { state.retentionCalls++; return { expiraEmLimpeza: deleteField() }; },
    async registrarResultadoCampanhaReserva() {}, async enviarEmailConfirmacaoReserva() { return { enviado: false, motivo: 'LOCAL_NO_SEND' }; },
    reservaVeioDoAgente: () => false,
    async enfileirarConfirmacaoReservaWhatsapp() {}, async processarConfirmacaoReservaWhatsapp() { return { enviado: false, motivo: 'LOCAL_NO_SEND' }; },
    async fetch() { state.remoteCalls++; assert.fail('No external request is allowed'); },
  });
  vm.runInContext(compiled, context);
  return { state, raw: () => raw, run: () => context.exports.processarWebhookPagamento(event) };
}

test('real Admin SDK rejects Web SDK delete/Timestamp objects locally without any commit', () => {
  assert.throws(() => validatePatch({ expiraEmLimpeza: deleteField() }), /DeleteFieldValueImpl/);
  assert.throws(() => validatePatch({ dataPagamento: WebTimestamp.fromMillis(1700000000000) }), /Timestamp.*doesn't match|same NPM package/s);
  assert.doesNotThrow(() => validatePatch({ expiraEmLimpeza: FieldValue.delete(), dataPagamento: new Date() }));
  assert.doesNotThrow(() => validatePatch({ expiraEmLimpeza: FieldValue.delete(), dataPagamento: AdminTimestamp.fromMillis(1700000000000) }));
});

test('actual webhook Admin transaction accepts only Admin sentinel, confirms payment and removes retention', async () => {
  const f = fixture(); await f.run();
  assert.equal(f.state.adminWrites.length, 1); assert.equal(f.state.webWrites.length, 0);
  assert.ok(f.state.adminWrites[0].expiraEmLimpeza.isEqual(FieldValue.delete()));
  assert.ok(f.state.adminWrites[0].dataPagamento instanceof Date);
  assert.equal(f.raw().status, 'pago'); assert.equal(f.raw().confirmada, true); assert.equal('expiraEmLimpeza' in f.raw(), false);
  assert.equal(f.state.retentionCalls, 1); assert.equal(f.state.remoteCalls, 0);
  assert.equal(f.state.capacityChecks, 1);
});

test('actual webhook preserves existing Admin Timestamp rather than copying the initial Web Timestamp', async () => {
  const paymentDate = AdminTimestamp.fromMillis(1700000000000), f = fixture({ paymentDate });
  await f.run(); assert.equal(f.state.adminWrites[0].dataPagamento, paymentDate);
  assert.equal(f.raw().dataPagamento.toMillis(), paymentDate.toMillis()); assert.equal(f.state.remoteCalls, 0);
});

test('date removed between Web snapshot and Admin transaction does not introduce a foreign Timestamp fallback', async () => {
  const f = fixture({ paymentDate: AdminTimestamp.fromMillis(1700000000000), removeDateAfterWebRead: true });
  await f.run(); assert.ok(f.state.adminWrites[0].dataPagamento instanceof Date);
  assert.equal(f.raw().status, 'pago'); assert.equal(f.state.remoteCalls, 0);
});

test('actual webhook fallback retains Web SDK deleteField for updateDoc callers', async () => {
  const f = fixture({ admin: false }); await f.run();
  assert.equal(f.state.adminWrites.length, 0); assert.equal(f.state.webWrites.length, 1);
  assert.equal(f.state.webWrites[0].expiraEmLimpeza.constructor.name, deleteField().constructor.name);
  assert.equal(f.raw().status, 'pago'); assert.equal(f.state.remoteCalls, 0);
});
