const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const sourceMode = process.env.VAGAFOGO_TEST_SOURCE === '1';
if (sourceMode) require('ts-node').register({ project: path.join(__dirname, '../tsconfig.json'), transpileOnly: true });
const folder = sourceMode ? 'src' : 'dist';
const realFirestore = require('firebase/firestore');
const { Timestamp } = realFirestore;
const now = Date.now();
const old = Timestamp.fromMillis(now - 72 * 60 * 60 * 1000);
const future = Timestamp.fromMillis(now + 72 * 60 * 60 * 1000);
const expired = Timestamp.fromMillis(now - 60_000);
let fixture;

function setup(t, initial, createdAt = {}) {
  fixture = { rows: new Map(Object.entries(initial)), writes: [], createdAt };
  t.mock.method(globalThis, 'fetch', async () => { throw Error('Remote provider access is forbidden in retention tests'); });
  return fixture;
}
const comparable = (value) => typeof value?.toMillis === 'function' ? value.toMillis() : value instanceof Date ? value.getTime() : value;
const nested = (value, field) => field.split('.').reduce((current, key) => current?.[key], value);
const document = (documentPath) => ({ path: documentPath, id: documentPath.split('/').at(-1),
  async get() { return snapshot(this); },
  async delete() { fixture.rows.delete(documentPath); fixture.writes.push({ type: 'delete', path: documentPath }); },
  async update(data) { fixture.rows.set(documentPath, { ...fixture.rows.get(documentPath), ...data }); fixture.writes.push({ type: 'update', path: documentPath }); },
});
const snapshot = (ref) => ({ id: ref.id, ref, exists: fixture.rows.has(ref.path), data: () => fixture.rows.get(ref.path), createTime: fixture.createdAt[ref.path] ?? old });
const collection = (collectionPath, filters = [], maximum = Infinity) => ({ path: collectionPath,
  doc: (id) => document(collectionPath + '/' + id),
  where: (field, operator, value) => collection(collectionPath, [...filters, { field, operator, value }], maximum),
  limit: (value) => collection(collectionPath, filters, value),
  async get() {
    const docs = [...fixture.rows].filter(([key, raw]) => key.startsWith(collectionPath + '/') && !key.slice(collectionPath.length + 1).includes('/')
      && filters.every(({ field, operator, value }) => {
        const current = comparable(nested(raw, field));
        if (operator === '==') return current === comparable(value);
        if (operator === '<=') return current !== undefined && current <= comparable(value);
        if (operator === 'in') return value.includes(current);
        throw Error('Unsupported fixture query: ' + operator);
      })).slice(0, maximum).map(([key]) => snapshot(document(key)));
    return { docs, size: docs.length, empty: docs.length === 0 };
  },
});
const db = { collection,
  batch() {
    const refs = [];
    return { delete(ref) { refs.push(ref); }, async commit() { for (const ref of refs) await ref.delete(); } };
  },
};
const replaceModule = (id, exports) => {
  const filename = require.resolve(id);
  require.cache[filename] = { id: filename, filename, loaded: true, exports };
};
replaceModule('firebase/firestore', { ...realFirestore,
  collection: (_db, collectionPath) => collection(collectionPath),
  where: (field, operator, value) => ({ field, operator, value }),
  limit: (maximum) => ({ maximum }),
  query: (ref, ...constraints) => constraints.reduce((current, item) => item.maximum
    ? current.limit(item.maximum) : current.where(item.field, item.operator, item.value), ref),
  getDocs: async (ref) => ref.get(), deleteDoc: (ref) => ref.delete(),
});
replaceModule(`../${folder}/services/firebase`, { db });
replaceModule(`../${folder}/services/firebaseAdmin`, { obterFirestoreAdmin: () => db });
const retention = require(`../${folder}/services/reservaRetention`);

test('a linked payment never expires based only on its local status, including cancelled and refused records', () => {
  for (const status of ['aguardando', 'pending', 'processing', 'cancelado', 'refused']) {
    for (const field of ['asaasPaymentId', 'pagamentoId']) {
      assert.equal(retention.reservaDeveExpirarAutomaticamente({ status, [field]: 'pay_synthetic_existing' }), false);
    }
    assert.equal(retention.reservaDeveExpirarAutomaticamente({ status }), true);
  }
  assert.equal(retention.reservaDeveExpirarAutomaticamente({ status: 'aguardando', asaasPaymentId: '   ', pagamentoId: '' }), true);
});

test('scheduled expiry and legacy fallback delete only uncharged pending reservations and preserve stale paid TTLs', async (t) => {
  const protectedRows = {
    'reservas/pix-expired': { status: 'aguardando', asaasPaymentId: 'pay_pix', criadoEm: old, expiraEmLimpeza: expired },
    'reservas/card-expired': { status: 'pending', formaPagamento: 'CREDIT_CARD', pagamentoId: 'pay_card', criadoEm: old, expiraEmLimpeza: expired },
    'reservas/paid-stale-ttl': { status: 'pago', confirmada: true, criadoEm: old, expiraEmLimpeza: expired },
    'reservas/linked-without-ttl': { status: 'aguardando', asaasPaymentId: 'pay_legacy', criadoEm: old },
    'reservas/cancelled-linked': { status: 'cancelado', pagamentoId: 'pay_check_before_deleting', criadoEm: old, expiraEmLimpeza: expired },
    'reservas/future-uncharged': { status: 'aguardando', criadoEm: Timestamp.now(), expiraEmLimpeza: future },
  };
  const state = setup(t, { ...protectedRows,
    'reservas/uncharged-expired': { status: 'aguardando', criadoEm: old, expiraEmLimpeza: expired },
    'reservas/uncharged-legacy': { status: 'pending', criadoEm: old },
  });
  const result = await retention.limparReservasNaoPagasExpiradas('offline-test');
  assert.equal(result.removidas, 2);
  assert.deepEqual([...state.rows.keys()].sort(), Object.keys(protectedRows).sort());
  for (const [key, value] of Object.entries(protectedRows)) assert.deepEqual(state.rows.get(key), value);
  assert.deepEqual(state.writes.map((write) => write.path).sort(), ['reservas/uncharged-expired', 'reservas/uncharged-legacy']);
});

test('startup legacy cleanup preserves linked charges without timestamps and still handles uncharged old and recent records', async (t) => {
  const state = setup(t, {
    'reservas/old-pix': { status: 'aguardando', asaasPaymentId: 'pay_preserve' },
    'reservas/old-card': { status: 'pending', pagamentoId: 'pay_also_preserve' },
    'reservas/old-cancelled-linked': { status: 'cancelado', asaasPaymentId: 'pay_verify_later' },
    'reservas/old-uncharged': { status: 'aguardando' },
    'reservas/recent-uncharged': { status: 'aguardando' },
  }, { 'reservas/recent-uncharged': Timestamp.now() });
  const result = await retention.processarReservasLegadasNaoPagas('offline-test');
  assert.equal(result.removidas, 1);
  assert.equal(result.atualizadas, 1);
  assert.equal(state.rows.has('reservas/old-uncharged'), false);
  assert.ok(state.rows.get('reservas/recent-uncharged').expiraEmLimpeza.toMillis() > now);
  for (const key of ['old-pix', 'old-card', 'old-cancelled-linked']) {
    assert.ok(state.rows.has('reservas/' + key));
    assert.ok(!state.writes.some((write) => write.path === 'reservas/' + key));
  }
});

test('provisional duplicate cleanup retains linked payments even when a confirmed reservation has the same intent', async (t) => {
  const intent = { atribuicao: { agentSessionId: 'whatsapp_5561999990000' }, telefone: '5561999990000', data: '2099-12-06',
    horario: '10:00', atividade: 'Brunch', participantes: 2, valor: 200, pacoteIds: ['brunch'], criadoEm: old };
  const state = setup(t, {
    'reservas/confirmed': { ...intent, status: 'pago', confirmada: true },
    'reservas/pix-linked': { ...intent, status: 'aguardando', asaasPaymentId: 'pay_pix_keep' },
    'reservas/card-linked': { ...intent, status: 'pending', pagamentoId: 'pay_card_keep' },
    'reservas/uncharged-duplicate': { ...intent, status: 'aguardando' },
    'whatsapp_notificacoes_internas/uncharged-duplicate': { status: 'aguardando' },
  });
  const result = await retention.limparDuplicidadesProvisoriasConfirmadas('offline-test');
  assert.equal(result.removidas, 1);
  assert.equal(state.rows.has('reservas/uncharged-duplicate'), false);
  assert.equal(state.rows.has('whatsapp_notificacoes_internas/uncharged-duplicate'), false);
  for (const key of ['confirmed', 'pix-linked', 'card-linked']) assert.ok(state.rows.has('reservas/' + key));
});
