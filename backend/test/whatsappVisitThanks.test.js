const test = require('node:test');
const assert = require('node:assert/strict');
const { dentroDoHorarioAgradecimento, reservaElegivelAgradecimento, processarAgradecimentosPendentes } = require('../dist/services/whatsappVisitThanks');

class Database {
  constructor(records = {}) { this.records = new Map(Object.entries(records)); }
  document(path) {
    const database = this;
    return { path, id: path.split('/').at(-1),
      async get() { const value = database.records.get(path); return { id: this.id, exists: !!value, ref: this, data: () => value ? {...value} : undefined }; },
      async set(value, options) { database.records.set(path, {...(options?.merge ? database.records.get(path) : {}), ...value}); },
    };
  }
  collection(name) {
    const database = this;
    return { doc(id) { return database.document(`${name}/${id}`); }, where(field, _operator, value) {
      return { async get() { const refs = [...database.records].filter(([key, raw]) => key.startsWith(`${name}/`) && raw[field] === value).map(([key]) => database.document(key));
        return { docs: await Promise.all(refs.map((ref) => ref.get())) }; } };
    } };
  }
  async runTransaction(callback) {
    this.beforeTransaction?.(); this.beforeTransaction = undefined;
    const writes = []; const result = await callback({ get: (ref) => ref.get(), set: (...args) => writes.push(args) });
    for (const [ref, data, options] of writes) await ref.set(data, options);
    return result;
  }
  batch() { const writes = []; return { set: (...args) => writes.push(args), async commit() { for (const [ref, data, options] of writes) await ref.set(data, options); } }; }
}
const booking = (extra = {}) => ({ nome: 'Visitante Exemplo', data: '2026-12-30', status: 'pago', telefone: '62987654321', chegou: false, origem: 'manual', ...extra });
const now = () => new Date('2026-12-30T17:30:00-03:00');

test('17h30 em Brasília; não antecipa nem continua no período noturno', () => {
  assert.equal(dentroDoHorarioAgradecimento(new Date('2026-12-30T20:29:59Z')), false);
  assert.equal(dentroDoHorarioAgradecimento(new Date('2026-12-30T20:30:00Z')), true);
  assert.equal(dentroDoHorarioAgradecimento(new Date('2026-12-31T01:00:00Z')), false);
  assert.equal(dentroDoHorarioAgradecimento(now(), {agradecimentoVisitaAtivo:false}), false);
});
test('somente reservas pagas e ativas da visita de hoje, inclusive manuais sem chegada', () => {
  assert.equal(reservaElegivelAgradecimento(booking(), '2026-12-30'), true);
  for (const patch of [{status:'cancelado'}, {status:'estornado'}, {status:'aguardando'}, {data:'2026-12-31'}, {cancelada:true}, {teste:true}, {telefone:''}])
    assert.equal(reservaElegivelAgradecimento(booking(patch), '2026-12-30'), false);
});
test('duas reservas e formatos de telefone do mesmo titular geram um único agradecimento', async () => {
  const db = new Database({'reservas/a':booking(), 'reservas/b':booking({telefone:'556287654321', data:'30/12/2026'})});
  const sent = [];
  const deps = {db, now, send:async (...args) => {sent.push(args); return {enviado:true,messageId:'receipt'};}};
  await processarAgradecimentosPendentes(deps); await processarAgradecimentosPendentes(deps);
  assert.equal(sent.length, 1);
  assert.match(sent[0][1], /Obrigada pela visita de hoje/);
  assert.match(sent[0][2], /^agradecimento-visita:2026-12-30:/);
  assert.equal(db.records.get('reservas/a').whatsappAgradecimentoVisitaEnviado, true);
  assert.equal(db.records.get('reservas/b').whatsappAgradecimentoVisitaEnviado, true);
});
test('respeita recusa e não envia antes do horário', async () => {
  const db = new Database({'reservas/a':booking(), 'crm_whatsapp_contatos/5562987654321':{marketingOptIn:false}});
  let sent = 0;
  const deps = {db, now, send:async () => {sent++;return {enviado:true};}};
  await processarAgradecimentosPendentes({...deps, now:()=>new Date('2026-12-30T17:29:00-03:00')});
  await processarAgradecimentosPendentes(deps);
  assert.equal(sent, 0);
});
test('aguarda o ritmo do gateway e reutiliza a mesma chave no reenvio', async () => {
  const db = new Database({'reservas/a':booking()});
  let current = now(); const sent = [];
  const deps = {db, now:()=>current, send:async (...args) => {sent.push(args);return sent.length === 1 ? {enviado:false,motivo:'DISPATCH_PACED',retryAfterMs:60000} : {enviado:true};}};
  await processarAgradecimentosPendentes(deps);
  current = new Date(now().getTime()+30000); await processarAgradecimentosPendentes(deps); assert.equal(sent.length,1);
  current = new Date(now().getTime()+60000); await processarAgradecimentosPendentes(deps); assert.equal(sent.length,2);
  assert.equal(sent[0][2],sent[1][2]); assert.equal(sent[0][1],sent[1][1]);
});
test('revalida cancelamento ocorrido depois da seleção e antes do envio', async () => {
  const db = new Database({'reservas/a':booking()});
  db.beforeTransaction = () => db.records.set('reservas/a',booking({status:'cancelado'}));
  let sent = 0;
  await processarAgradecimentosPendentes({db,now,send:async()=>{sent++;return {enviado:true};}});
  assert.equal(sent,0);
});
