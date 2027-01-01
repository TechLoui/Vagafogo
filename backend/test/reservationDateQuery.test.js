const test = require('node:test');
const assert = require('node:assert/strict');
const { consultarReservasDia, consultarReservasPeriodo } = require('../dist/services/reservationDateQuery');
const { reservationFlowFixture } = require('./helpers/reservationFlowFixture');
const { Timestamp } = require('firebase-admin/firestore');

test('same visit day includes strings, ISO strings, Brazilian dates and Timestamp dates without duplicates', async () => {
  const f = reservationFlowFixture({
    'reservas/string': { data: '2027-01-02' },
    'reservas/iso': { data: '2027-01-02T12:00:00-03:00' },
    'reservas/br': { data: '02/01/2027' },
    'reservas/timestamp': { data: Timestamp.fromDate(new Date('2027-01-02T15:00:00Z')) },
    'reservas/upper': { Data: new Date('2027-01-02T14:00:00Z') },
    'reservas/duplicate': { data: new Date('2027-01-02T13:00:00Z'), Data: '2027-01-02' },
    'reservas/stale-upper': { data: '2027-01-03', Data: '2027-01-02' },
    'reservas/other': { data: '2027-01-03' },
  });
  const result = await consultarReservasDia(f.db, '2027-01-02');
  assert.deepEqual(result.docs.map((doc) => doc.id).sort(), ['br', 'duplicate', 'iso', 'string', 'timestamp', 'upper']);
  assert.equal(result.size, 6);
});

test('Timestamp day boundaries follow Brasília, including the end of the month', async () => {
  const f = reservationFlowFixture({
    'reservas/before': { data: new Date('2027-02-01T02:59:59.999Z') },
    'reservas/start': { data: new Date('2027-02-01T03:00:00Z') },
    'reservas/end': { data: new Date('2027-02-02T02:59:59.999Z') },
    'reservas/after': { data: new Date('2027-02-02T03:00:00Z') },
  });
  assert.deepEqual((await consultarReservasDia(f.db, '2027-02-01')).docs.map((doc) => doc.id).sort(), ['end', 'start']);
  assert.deepEqual((await consultarReservasDia(f.db, '2027-01-31')).docs.map((doc) => doc.id), ['before']);
});

test('monthly calendar reads historical formats too and keeps every read inside the transaction', async () => {
  const f = reservationFlowFixture({
    'reservas/month-start': { data: '01/01/2027' },
    'reservas/month-end': { Data: '31/01/2027' },
    'reservas/timestamp': { data: new Date('2027-01-15T13:00:00Z') },
    'reservas/outside': { data: '01/02/2027' },
  });
  let reads = 0;
  const result = await f.db.runTransaction((tx) => consultarReservasPeriodo(f.db, '2027-01-01', '2027-02-01', {
    transaction: { ...tx, get(query) { reads++; return tx.get(query); } },
  }));
  assert.equal(result.size, 3);
  assert.equal(reads, 12);
});

test('date query failures do not turn partial data into free seats', async () => {
  const f = reservationFlowFixture({ 'reservas/paid': { data: '2027-01-02' } });
  const transaction = { get(query) { return Promise.reject(new Error('LOCAL_READ_UNAVAILABLE')); } };
  await assert.rejects(consultarReservasDia(f.db, '2027-01-02', { transaction }), /LOCAL_READ_UNAVAILABLE/);
  await assert.rejects(consultarReservasPeriodo(f.db, '2027-01-01', '2027-03-01'), /BOOKING_DATE_RANGE_TOO_LARGE/);
  assert.throws(() => consultarReservasDia(f.db, '2027-02-30'), /BOOKING_DATE_INVALID/);
});
