import { createHash } from "crypto";
import { FieldValue } from "firebase-admin/firestore";
import { obterFirestoreAdmin } from "./firebaseAdmin";
import { removerDadosCartao } from "./sensitiveData";
import { normalizarDataNascimento } from "./customerBirthday";
import { normalizarDataDisparo } from "./whatsappDispatchDate";
import { reservaContaParaDisponibilidade, reservaEstaConfirmada } from "./reservaStatus";
import { conferirCapacidadeNaTransacao, horariosCapacidadeReserva, normalizarHorarioCapacidade,
  pacoteIdsCapacidade, participantesCapacidade, ReservationCapacityError } from "./reservationCapacity";

type Data = Record<string, any>;
type Options = { criar?: boolean; somenteAgenda?: boolean; expectedRevision?: number };
type Dependencies = { db?: FirebaseFirestore.Firestore | null; now?: Date };
const editable = ["nome", "cpf", "email", "telefone", "dataNascimento", "data", "horario", "pacoteIds", "comboId",
  "participantes", "participantesPorTipo", "idadesPorTipo", "adultos", "criancas", "bariatrica", "naoPagante", "valor",
  "status", "observacao", "temPet", "educativo", "confirmouCarteirinhaBariatrica", "perguntasPersonalizadas",
  "areaMesa", "mesaPrincipalId", "mesaSecundariaId", "mesasSelecionadas", "capacidadeMesas", "whatsappMarketingOptIn",
  "whatsappMarketingOptInAtualizadoEm", "dataWhatsappMarketingOptIn", "origemWhatsappMarketingOptIn",
  "pagamentoRegistradoNoAsaas", "formaPagamento", "formaPagamentoAutomatica", "dataPagamento"];
const record = (value: unknown): Data => value && typeof value === "object" && !Array.isArray(value) ? value as Data : {};
const text = (value: unknown) => String(value ?? "").trim();
const number = (value: unknown) => Math.max(0, Math.trunc(Number(value) || 0));
const ids = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.map(text).filter(Boolean))] : [];
const total = (value: unknown) => Object.values(record(value)).reduce<number>((sum, item) => sum + number(item), 0);
const sameIds = (a: string[], b: string[]) => [...a].sort().join("\0") === [...b].sort().join("\0");
const stable = (value: any): any => value instanceof Date ? value.toISOString() : Array.isArray(value) ? value.map(stable)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)])) : value;
const dateValue = (value: any) => {
  if (value?.toDate) return value.toDate();
  if (value instanceof Date) return value;
  if (Number.isFinite(value?.seconds ?? value?._seconds)) return new Date(Number(value.seconds ?? value._seconds) * 1000);
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : undefined;
};

const normalize = (input: Data, original: Data | undefined, packages: Data[], onlySchedule: boolean, now: Date) => {
  const allowed = onlySchedule ? ["data", "horario"] : editable;
  const patch = removerDadosCartao(Object.fromEntries(allowed.filter((key) => input[key] !== undefined).map((key) => [key, input[key]]))) as Data;
  for (const key of ["dataPagamento", "dataWhatsappMarketingOptIn", "whatsappMarketingOptInAtualizadoEm"]) {
    if (patch[key] !== undefined) { const date = dateValue(patch[key]); if (!date) delete patch[key]; else patch[key] = date; }
  }
  const result = { ...original, ...patch };
  result.data = normalizarDataDisparo(result.data ?? result.Data);
  if (!result.data) throw new ReservationCapacityError("BOOKING_DATE_INVALID", "Escolha uma data válida para a visita.");
  result.horario = normalizarHorarioCapacidade(result.horario ?? result.Horario);
  const selected = ids(result.pacoteIds);
  if (!selected.length || selected.some((id) => !packages.some((pack) => pack.id === id))) {
    throw new ReservationCapacityError("BOOKING_PACKAGE_INVALID", "Selecione as experiências da reserva.");
  }
  result.pacoteIds = selected;
  result.atividade = selected.map((id) => packages.find((pack) => pack.id === id)!.nome).join(" + ");
  result.horariosPorPacote = Object.fromEntries(selected.flatMap((id) => {
    const pack = packages.find((item) => item.id === id)!;
    const hour = pack.modoHorario === "intervalo" ? text(result.horariosPorPacote?.[id]) : result.horario;
    return hour ? [[id, hour]] : [];
  }));
  if (original?.chegou === true && (normalizarDataDisparo(original.data ?? original.Data) !== result.data
    || normalizarHorarioCapacidade(original.horario ?? original.Horario) !== result.horario)) {
    throw new ReservationCapacityError("BOOKING_ALREADY_USED", "Esta reserva já teve chegada registrada. Confira a chegada antes de remarcar.");
  }
  if (original && result.comboId && !sameIds(ids(original.pacoteIds), selected)) result.comboId = null;
  if (!onlySchedule) {
    if (!text(result.nome) || text(result.nome).length > 180) throw new ReservationCapacityError("BOOKING_CUSTOMER_INVALID", "Informe o nome do titular.");
    if (patch.dataNascimento && !normalizarDataNascimento(patch.dataNascimento)) throw new ReservationCapacityError("BOOKING_BIRTHDAY_INVALID", "Confira a data de nascimento.");
    if (patch.dataNascimento) result.dataNascimento = normalizarDataNascimento(patch.dataNascimento);
    if (!Number.isFinite(Number(result.valor)) || Number(result.valor) < 0) throw new ReservationCapacityError("BOOKING_VALUE_INVALID", "Confira o valor da reserva.");
    result.participantes = Math.max(number(result.participantes), total(result.participantesPorTipo),
      number(result.adultos) + number(result.criancas) + number(result.bariatrica) + number(result.naoPagante));
    if (!result.participantes) throw new ReservationCapacityError("BOOKING_PARTICIPANTS_INVALID", "Adicione os participantes da reserva.");
    const groups = Array.isArray(original?.gruposParticipacao) ? original!.gruposParticipacao : [];
    if (groups.length > 1 && (!sameIds(ids(original?.pacoteIds), selected)
      || original?.participantes !== result.participantes || JSON.stringify(stable(original?.participantesPorTipo)) !== JSON.stringify(stable(result.participantesPorTipo)))) {
      throw new ReservationCapacityError("BOOKING_GROUP_EDIT_REQUIRES_REVIEW", "Esta reserva tem grupos diferentes. Preserve os participantes e use a alteração de data e horário.");
    }
    if (groups.length <= 1) result.gruposParticipacao = [{ ...(groups[0] || {}), tipo: result.comboId ? "combo" : "pacote",
      refId: result.comboId || selected[0], nome: result.atividade, pacoteIds: selected, participantes: result.participantes,
      participantesPorTipo: result.participantesPorTipo || {}, idadesPorTipo: result.idadesPorTipo || {} }];
    result.naoConsomeDisponibilidade = false;
  }
  if (original?.Data !== undefined) result.Data = result.data;
  if (original?.Horario !== undefined) result.Horario = result.horario;
  if (result.cotacao && typeof result.cotacao === "object") result.cotacao = {
    ...result.cotacao, data: result.data, horario: result.horario, horariosPorPacote: result.horariosPorPacote,
  };
  if (!original) { result.origem = "manual"; result.criadaManualmente = true; result.status = "confirmado"; result.criadoEm = now; }
  else if (reservaEstaConfirmada(original)) result.status = original.status;
  result.confirmada = reservaEstaConfirmada(result);
  return result;
};

const addsSeats = (before: Data | undefined, after: Data, packages: Data[], now: Date) => {
  if (!reservaContaParaDisponibilidade(after, now.getTime())) return false;
  if (!before || !reservaContaParaDisponibilidade(before, now.getTime())
    || normalizarDataDisparo(before.data ?? before.Data) !== after.data) return true;
  const previousIds = pacoteIdsCapacidade(before, packages);
  return pacoteIdsCapacidade(after, packages).some((id) => {
    if (!previousIds.includes(id) || participantesCapacidade(after, id) > participantesCapacidade(before, id)) return true;
    if (packages.find((pack) => pack.id === id)?.modoHorario === "intervalo") return false;
    const previous = horariosCapacidadeReserva(before, id, packages);
    return horariosCapacidadeReserva(after, id, packages).some((hour) => !previous.includes(hour));
  });
};

export const salvarReservaAdmin = async (id: string, rawInput: unknown, actorUid: string, options: Options = {}, dependencies: Dependencies = {}) => {
  if (!id || id.length > 180 || /[\/\\\u0000-\u001f]/.test(id) || id === "." || id === ".." || !actorUid) throw new Error("ADMIN_RESERVATION_INPUT_INVALID");
  const db = dependencies.db === undefined ? obterFirestoreAdmin() : dependencies.db;
  if (!db) throw new Error("FIREBASE_ADMIN_UNAVAILABLE");
  const now = dependencies.now ?? new Date();
  const input = record(rawInput);
  const requestHash = createHash("sha256").update(JSON.stringify(stable(removerDadosCartao(Object.fromEntries(editable.filter((key) => input[key] !== undefined).map((key) => [key, input[key]])))))).digest("hex");
  return db.runTransaction(async (tx) => {
    const ref = db.collection("reservas").doc(id);
    const [snapshot, catalog] = await Promise.all([tx.get(ref), tx.get(db.collection("pacotes"))]);
    const original = snapshot.data();
    if (options.criar && original) {
      if (original.adminCreateHash === requestHash && original.adminCreatedBy === actorUid) return { id, bookingRevision: original.bookingRevision, replayed: true };
      throw new ReservationCapacityError("BOOKING_ALREADY_EXISTS", "Esta reserva já foi registrada. Atualize a lista antes de continuar.");
    }
    if (!options.criar && !original) throw new ReservationCapacityError("BOOKING_NOT_FOUND", "A reserva não foi encontrada.");
    const revision = number(original?.bookingRevision);
    if (original && options.expectedRevision !== undefined && options.expectedRevision !== revision) {
      throw new ReservationCapacityError("BOOKING_CHANGED", "A reserva foi atualizada por outra pessoa. Abra novamente para editar.");
    }
    const packages = catalog.docs.map((doc) => ({ id: doc.id, ...doc.data() }));
    const result = normalize(input, original, packages, options.somenteAgenda === true, now);
    const increases = addsSeats(original, result, packages, now);
    let dayRef: FirebaseFirestore.DocumentReference | undefined;
    if (increases) dayRef = await conferirCapacidadeNaTransacao(db, tx, id, result, { now, permitirHorarioPassado: true });
    else dayRef = db.collection("disponibilidade").doc(result.data);
    if (!increases) await tx.get(dayRef);
    // Even metadata-only changes use the same date fence, so a checkout can
    // never calculate availability from a half-applied manual update.
    tx.set(dayRef, { checkoutCapacityRevision: FieldValue.increment(1) }, { merge: true });
    if (original && normalizarDataDisparo(original.data ?? original.Data) !== result.data) {
      const oldDay = normalizarDataDisparo(original.data ?? original.Data);
      if (oldDay) tx.set(db.collection("disponibilidade").doc(oldDay), { checkoutCapacityRevision: FieldValue.increment(1) }, { merge: true });
    }
    const saved = { ...result, bookingRevision: revision + 1, atualizadoEm: now, atualizadoPor: actorUid,
      ...(options.criar ? { adminCreateHash: requestHash, adminCreatedBy: actorUid } : {}) };
    tx.set(ref, removerDadosCartao(saved) as Data);
    tx.create(db.collection("reservas_auditoria_capacidade").doc(), { reservaId: id, actorUid, criadoEm: now,
      acao: options.criar ? "criada" : options.somenteAgenda ? "remarcada" : "editada", bookingRevision: revision + 1,
      antes: original ? { data: normalizarDataDisparo(original.data ?? original.Data), horario: original.horario ?? null, participantes: original.participantes ?? 0 } : null,
      depois: { data: result.data, horario: result.horario, participantes: result.participantes } });
    return { id, bookingRevision: revision + 1, replayed: false };
  });
};
