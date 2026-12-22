const test = require("node:test");
const assert = require("node:assert/strict");
const firebaseAdmin = require("../dist/services/firebaseAdmin.js");

const {
  cpfValidoParaReservaAgente,
  consultarReservaClienteAgente,
  reservaClientePodeConsultar,
  reservationDraftIdentity,
  reservaAgenteTemConfirmacaoResumo,
} = require("../dist/services/agentReservationTools.js");

test("pagamento exige confirmacao explicita do resumo", () => {
  assert.equal(reservaAgenteTemConfirmacaoResumo({}), false);
  assert.equal(reservaAgenteTemConfirmacaoResumo({ confirmouResumo: false }), false);
  assert.equal(reservaAgenteTemConfirmacaoResumo({ confirmouResumo: "true" }), false);
  assert.equal(reservaAgenteTemConfirmacaoResumo({ confirmouResumo: true }), true);
});

test("CPF precisa passar pelos dois digitos verificadores antes do pagamento", () => {
  assert.equal(cpfValidoParaReservaAgente("529.982.247-25"), true);
  assert.equal(cpfValidoParaReservaAgente("970.560.661-15"), false);
  assert.equal(cpfValidoParaReservaAgente("979.560.661-16"), false);
  assert.equal(cpfValidoParaReservaAgente("111.111.111-11"), false);
  assert.equal(cpfValidoParaReservaAgente("123"), false);
  assert.equal(cpfValidoParaReservaAgente("529982247250"), false);
});

test("consulta da reserva exige identidade diferente no site e no WhatsApp", () => {
  const reserva = { cpf: "529.982.247-25", telefone: "+55 (62) 99222-5471" };
  assert.equal(reservaClientePodeConsultar(reserva, { canal: "site", cpf: "52998224725" }), true);
  assert.equal(reservaClientePodeConsultar(reserva, { canal: "site", cpf: "11111111111" }), false);
  assert.equal(reservaClientePodeConsultar(reserva, { canal: "site", telefone: reserva.telefone }), false);
  assert.equal(reservaClientePodeConsultar(reserva, { canal: "whatsapp", telefone: "556292225471" }), true);
  assert.equal(reservaClientePodeConsultar(reserva, { canal: "whatsapp", telefone: "5562999999999" }), false);
});

const mockLookup = (t, records = {}) => {
  const reads = [];
  t.mock.method(firebaseAdmin, "obterFirestoreAdmin", () => ({
    collection: (name) => {
      assert.equal(name, "reservas");
      return {
        where: (field, operator, value) => ({ get: async () => {
          assert.ok(["cpf", "CPF"].includes(field));
          assert.equal(operator, "==");
          reads.push({ field, value });
          return { docs: Object.entries(records).filter(([, row]) => row[field] === value)
            .map(([id, row]) => ({ id, data: () => row })) };
        } }),
        doc: (id) => ({ get: async () => ({ data: () => records[id] }) }),
      };
    },
  }));
  return reads;
};
const RESERVATION_ID = "d65f6a92-03b6-4d11-a649-b74bd0efeb98";
const customerReservation = { cpf: "529.982.247-25", telefone: "+55 (62) 99222-5471", atividade: "Brunch",
  horario: "11:00", data: "2099-01-01", status: "pago", participantes: 2, nome: "PRIVATE NAME", email: "PRIVATE EMAIL" };

test("CPF do titular localiza reservas do site sem expor identificadores ou contatos", async (t) => {
  const reads = mockLookup(t, {
    [RESERVATION_ID]: customerReservation,
    legacy: { ...customerReservation, cpf: undefined, CPF: "52998224725", data: "2099-01-03" },
    unrelated: { ...customerReservation, cpf: "11144477735", data: "2099-01-02" },
  });
  const result = await consultarReservaClienteAgente({ canal: "site", cpf: "52998224725" });
  assert.equal(result.encontrada, true);
  assert.deepEqual(result.reservas.map(item => item.data), ["2099-01-03", "2099-01-01"]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|cpf|email|telefone|codigo|reservaId|d65f6a92/);
  assert.equal(reads.length, 4);
});

test("consulta de detalhes não consulta o banco quando o CPF é ausente ou inválido", async (t) => {
  const reads = mockLookup(t);
  for (const canal of ["site", "whatsapp"]) for (const cpf of [undefined, "11111111111", "123"]) {
    assert.deepEqual(await consultarReservaClienteAgente({ canal, cpf, telefone: "556292225471" }),
      { encontrada: false, motivo: "cpf_necessario" });
  }
  assert.deepEqual(reads, []);
});

test("WhatsApp cruza o CPF com o número da conversa", async (t) => {
  mockLookup(t, {
    [RESERVATION_ID]: customerReservation,
    otherPhone: { ...customerReservation, telefone: "5562987654321", data: "2099-01-03" },
  });
  const input = { canal: "whatsapp", cpf: "52998224725" };
  const found = await consultarReservaClienteAgente({ ...input, telefone: "556292225471" });
  assert.deepEqual(found.reservas.map(item => item.data), ["2099-01-01"]);
  assert.deepEqual(await consultarReservaClienteAgente({ ...input, telefone: "5562999999999" }),
    { encontrada: false, motivo: "nao_localizada" });
  assert.deepEqual(await consultarReservaClienteAgente({ ...input, cpf: "11144477735", telefone: "556292225471" }),
    { encontrada: false, motivo: "nao_localizada" });
});

test("o vínculo interno da confirmação oficial continua exigindo uma reserva paga e o mesmo telefone", async (t) => {
  mockLookup(t, { [RESERVATION_ID]: customerReservation, pending: { ...customerReservation, status: "pendente" } });
  const input = { canal: "whatsapp", telefone: "556292225471", reservaId: RESERVATION_ID };
  assert.deepEqual(await consultarReservaClienteAgente(input), { confirmada: true });
  assert.deepEqual(await consultarReservaClienteAgente({ ...input, telefone: "5562999999999" }), { confirmada: false });
  assert.deepEqual(await consultarReservaClienteAgente({ ...input, reservaId: "pendente123" }), { confirmada: false });
  assert.deepEqual(await consultarReservaClienteAgente({ ...input, canal: "site" }), { confirmada: false });
});

test("rascunhos do site sao separados por atendimento, sem alterar o do WhatsApp", () => {
  const telefone = "5562992225471";
  const siteA = reservationDraftIdentity({ sessionId: "site_atendimento_um_123", telefone });
  const siteB = reservationDraftIdentity({ sessionId: "site_atendimento_dois_456", telefone });
  const whatsapp = reservationDraftIdentity({ sessionId: `whatsapp_${telefone}`, telefone });
  assert.notEqual(siteA.id, siteB.id);
  assert.notEqual(siteA.id, whatsapp.id);
  assert.equal(whatsapp.sessionId, `whatsapp_${telefone}`);
});
