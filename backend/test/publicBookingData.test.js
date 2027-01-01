const test = require('node:test');
const assert = require('node:assert/strict');
const { resumirOcupacaoPublica, publicBookingDateValid, codigoConsultaValido, cpfConsultaValido, normalizarCpfConsulta,
  PUBLIC_RESERVATION_LOOKUP_LIMIT, reservaPublicaDoTitular, consultarReservasPublicasTitular } = require('../dist/services/publicBookingData');
const { createAffiliateFirestore } = require('./helpers/affiliateFirestore');
const { transferirIndicacaoContinuacaoSite } = require('../dist/services/siteWhatsAppContinuation');

test('ocupação pública agrega por atividade/horário e não expõe clientes ou reservas', () => {
  const records = [
    { id: 'secret', nome: 'Private', cpf: '52998224725', email: 'private@example.com', status: 'pago', pacoteIds: ['brunch', 'trilha'], horario: '10:00', horariosPorPacote: { trilha: '11:00' }, participantes: 4, participantesPorTipo: { adulto: 2, crianca: 1, free: 1 }, naoPagante: 1 },
    { status: 'confirmado', pacoteIds: ['brunch'], horario: '10:00', participantes: 2 },
    { status: 'cancelado', pacoteIds: ['brunch'], horario: '10:00', participantes: 100 },
    { status: 'pago', naoConsomeDisponibilidade: true, pacoteIds: ['brunch'], horario: '10:00', participantes: 100 },
  ];
  const result = resumirOcupacaoPublica(records);
  assert.deepEqual(result, [
    { pacoteIds: ['brunch'], horario: '10:00', participantes: 106 },
    { pacoteIds: ['trilha'], horario: '11:00', participantes: 4 },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /secret|Private|cpf|email|52998224725/);
});

test('combo usa participantes de cada grupo, e registros legados continuam ocupando vagas', () => {
  const result = resumirOcupacaoPublica([
    { status: 'pago', gruposParticipacao: [{ pacoteIds: ['a', 'b'], participantesPorTipo: { adulto: 2, free: 1 }, participantes: 3 }], horario: '9:00' },
    { status: 'pago', atividade: 'Brunch Gastronômico', adultos: 2, naoPagante: 1, horario: '10:00' },
  ], [{ id: 'brunch', nome: 'Brunch Gastronômico' }]);
  assert.deepEqual(result, [
    { pacoteIds: ['a'], horario: '09:00', participantes: 3 },
    { pacoteIds: ['b'], horario: '09:00', participantes: 3 },
    { pacoteIds: ['brunch'], horario: '10:00', participantes: 3 },
  ]);
});

test('consulta do titular exige CPF correspondente e devolve DTO sem dados pessoais ou comerciais internos', () => {
  const record = { telefone: '+55 (62) 99999-1234', cpf: '52998224725', email: 'secret@example.com', nome: 'Private', valor: 100, participantes: 3, status: 'pago', data: '2026-12-01', atividade: 'Brunch', commercialAttribution: { partnerId: 'private' }, observacao: 'internal' };
  const result = reservaPublicaDoTitular('reservation', record, '52998224725');
  assert.equal(result.participantes, 3);
  assert.match(result.id, /^consulta_[a-f0-9]{24}$/); assert.notEqual(result.id, 'reservation');
  assert.equal(reservaPublicaDoTitular('reservation', record, '11144477735'), null);
  assert.equal(reservaPublicaDoTitular('reservation', record, ''), null);
  assert.doesNotMatch(JSON.stringify(result), /telefone|cpf|email|Private|partner|internal/);
});

test('validação pública rejeita datas impossíveis, CPF inválido e código curto ou caminho', () => {
  assert.equal(publicBookingDateValid('2026-02-30'), false);
  assert.equal(publicBookingDateValid('2026-12-01'), true);
  assert.equal(cpfConsultaValido('52998224725'), true);
  assert.equal(cpfConsultaValido('11111111111'), false);
  assert.equal(codigoConsultaValido('curto'), false);
  assert.equal(codigoConsultaValido('../reservas/outra-reserva'), false);
  assert.equal(codigoConsultaValido('52cddcbf-3cbd-4323-ad19-ac47d40dbca0'), true);
});

test('consulta pública usa somente CPF válido e nunca consulta IDs ou a coleção sem filtro', async () => {
  const fixture = createAffiliateFirestore({
    'reservas/normalized': { cpf: '52998224725', status: 'pago', atividade: 'Brunch', data: '2026-12-01' },
    'reservas/formatted': { cpf: '529.982.247-25', status: 'aguardando', atividade: 'Trilha', data: '2026-12-02' },
    'reservas/uppercase': { CPF: '52998224725', Status: 'confirmado', Atividade: 'Combo', Data: '2026-12-03', Horario: '13:00', Participantes: 2, Valor: 100 },
    'reservas/uppercase-formatted': { cpf: '', CPF: '529.982.247-25', atividade: 'Brunch', data: '2026-12-04' },
    'reservas/other-owner': { cpf: '11144477735', atividade: 'OTHER PRIVATE RESERVATION' },
  });
  const reads = [];
  const db = { collection(name) {
    assert.equal(name, 'reservas');
    return { where(field, operation, value) {
      assert.ok(['cpf', 'CPF'].includes(field)); assert.equal(operation, '==');
      assert.ok(['52998224725', '529.982.247-25'].includes(value)); reads.push([field, value]);
      return fixture.db.collection(name).where(field, operation, value);
    } };
  } };
  const result = await consultarReservasPublicasTitular('529.982.247-25', db);
  assert.equal(result.length, 4); assert.equal(reads.length, 4);
  assert.deepEqual(result.map((item) => item.data), ['2026-12-04', '2026-12-03', '2026-12-02', '2026-12-01']);
  assert.equal(result[1].participantes, 2); assert.equal(result[1].valor, 100); assert.equal(result[1].status, 'confirmado');
  assert.doesNotMatch(JSON.stringify(result), /52998224725|529\.982|OTHER PRIVATE|normalized|uppercase|formatted/);
});

test('CPF vazio, malformado ou com dígitos verificadores inválidos não toca o banco', async () => {
  const db = { collection() { assert.fail('Invalid CPF must not access Firestore'); } };
  for (const value of [undefined, null, {}, [], 52998224725, '', '11111111111', '52998224724', '52998224725/path', 'x52998224725', '5'.repeat(31)]) {
    assert.deepEqual(await consultarReservasPublicasTitular(value, db), []);
  }
  assert.equal(normalizarCpfConsulta(' 529.982.247-25 '), '52998224725');
});

test('correspondências repetidas são deduplicadas e um CPF conflitante não amplia o titular', async () => {
  const fixture = createAffiliateFirestore({
    'reservas/shared-match': { cpf: '52998224725', CPF: '529.982.247-25', atividade: 'Brunch' },
    'reservas/conflicting-owner': { cpf: '11144477735', CPF: '52998224725', atividade: 'DO NOT EXPOSE' },
  });
  const result = await consultarReservasPublicasTitular('52998224725', fixture.db);
  assert.equal(result.length, 1); assert.equal(result[0].atividade, 'Brunch');
  assert.deepEqual(await consultarReservasPublicasTitular('97056066115', fixture.db), []);
});

test('limita o retorno às vinte mais recentes depois de deduplicar, inclusive com IDs em ordem oposta', async () => {
  const fixture = createAffiliateFirestore(Object.fromEntries(Array.from({ length: 35 }, (_, index) => [
    `reservas/${String(100 - index).padStart(3, '0')}`, { cpf: '52998224725', CPF: '529.982.247-25',
      criadoEm: new Date(Date.UTC(2026, 0, index + 1)), atividade: `Visit ${index}`, data: '2027-01-01' },
  ])));
  const result = await consultarReservasPublicasTitular('52998224725', fixture.db);
  assert.equal(result.length, PUBLIC_RESERVATION_LOOKUP_LIMIT); assert.equal(result.length, 20);
  assert.equal(result[0].atividade, 'Visit 34'); assert.equal(result.at(-1).atividade, 'Visit 15');
  assert.equal(new Set(result.map((item) => item.id)).size, 20);
});

test('DTO público preserva somente campos autorizados e nunca divulga código, cliente, pagamento ou idades', () => {
  const actualCode = '52cddcbf-3cbd-4323-ad19-ac47d40dbca0';
  const raw = { cpf: '52998224725', nome: 'SECRET NAME', email: 'SECRET EMAIL', telefone: 'SECRET PHONE',
    id: actualCode, codigo: actualCode, codigoReserva: actualCode, asaasPaymentId: 'pay_SECRET', pixKey: 'SECRET PIX',
    idadesPorTipo: { child: [10] }, perguntasPersonalizadas: [{ resposta: 'SECRET ANSWER' }], creditCard: { number: 'SECRET CARD' },
    commercialAttribution: { agencyId: 'SECRET AGENCY', commissionRule: { value: 10 } }, atividade: 'Brunch',
    data: '2026-12-04', horario: '13:00', participantes: 3, valor: 100, status: 'pago', confirmada: true,
    dataPagamento: new Date('2026-12-01T13:00:00Z') };
  const result = reservaPublicaDoTitular(actualCode, raw, '52998224725');
  assert.deepEqual(Object.keys(result).sort(), ['atividade', 'confirmada', 'data', 'dataPagamento', 'horario', 'id', 'participantes', 'status', 'valor']);
  assert.doesNotMatch(JSON.stringify(result), /SECRET|52998224725|52cddcbf|creditCard|idadesPorTipo|commission|codigo/);
  assert.equal(result.id, reservaPublicaDoTitular(actualCode, raw, '52998224725').id);
  assert.notEqual(result.id, reservaPublicaDoTitular('other-id', raw, '52998224725').id);
  assert.equal(result.dataPagamento, '2026-12-01T13:00:00.000Z');
  for (const dataPagamento of [new Date('invalid'), { toDate() { throw new Error('bad legacy timestamp'); } }, 'not-a-date']) {
    assert.equal('dataPagamento' in reservaPublicaDoTitular(actualCode, { ...raw, dataPagamento }, '52998224725'), false);
  }
});

test('dependência indisponível falha sem retornar resultados parciais e CPF válido sem reserva retorna vazio', async () => {
  await assert.rejects(consultarReservasPublicasTitular('52998224725', null), /FIREBASE_ADMIN_UNAVAILABLE/);
  const fixture = createAffiliateFirestore({});
  assert.deepEqual(await consultarReservasPublicasTitular('52998224725', fixture.db), []);
});

test('continuação no WhatsApp transporta apenas o contexto validado da sessão, fora do texto do modelo', async () => {
  const bindings = [];
  const dependencies = { read: async (session) => session === 'site_original' ? 'server-context' : undefined,
    bind: async (...args) => { bindings.push(args); return { bound: true }; } };
  await transferirIndicacaoContinuacaoSite('site_original', '5562999991234', dependencies, true);
  await transferirIndicacaoContinuacaoSite('site_without_referral', '5562999991234', dependencies, true);
  await transferirIndicacaoContinuacaoSite('site_original', '123', dependencies, true);
  assert.deepEqual(bindings, [['server-context', 'whatsapp_5562999991234']]);
});
