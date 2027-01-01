import { obterFirestoreAdmin } from "./firebaseAdmin";
import { reservaContaParaDisponibilidade, reservaEstaConfirmada } from "./reservaStatus";

type Data = Record<string, any>;
const adminValue = (value: any): any => {
  if (value instanceof Date || value === null || typeof value !== "object") return value;
  if (typeof value.toDate === "function") return value.toDate();
  if (Array.isArray(value)) return value.map((item) => item === undefined ? null : adminValue(item));
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).map(([key, item]) => [key, adminValue(item)]));
};
const count = (value: unknown) => Math.max(0, Math.trunc(Number(value) || 0));
const sum = (value: unknown): number => value && typeof value === "object" && !Array.isArray(value)
  ? Object.values(value).reduce<number>((total, item) => total + count(item), 0) : 0;
const plain = (value: unknown) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const ids = (value: unknown): string[] => Array.isArray(value) ? value.map(String).filter(Boolean) : [];
export const normalizarHorarioCapacidade = (value: unknown) => {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(String(value ?? "").trim());
  return match && Number(match[1]) <= 23 ? `${match[1].padStart(2, "0")}:${match[2]}` : "";
};
const minute = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3));
export const relogioReserva = (now = new Date()) => ({
  data: new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now),
  minutos: minute(new Intl.DateTimeFormat("en-GB", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now)),
});
export const pacoteIdsCapacidade = (reservation: Data, packages: Data[], combos: Data[] = []) => {
  const selected = new Set([
    ...ids(reservation.pacoteIds), ...ids(reservation.pacoteId ? [reservation.pacoteId] : []),
    ...(Array.isArray(reservation.gruposParticipacao) ? reservation.gruposParticipacao.flatMap((group: Data) => ids(group?.pacoteIds)) : []),
  ]);
  if (!selected.size && reservation.comboId) ids(combos.find((combo) => combo.id === reservation.comboId)?.pacoteIds).forEach((id) => selected.add(id));
  if (!selected.size) {
    const activity = plain(reservation.atividade ?? reservation.Atividade);
    packages.filter((pack) => plain(pack.nome) && activity.includes(plain(pack.nome))).forEach((pack) => selected.add(pack.id));
  }
  return [...selected];
};
export const participantesCapacidade = (reservation: Data, packageId: string) => {
  const groups: Data[] = Array.isArray(reservation.gruposParticipacao) ? reservation.gruposParticipacao : [];
  const declared = Math.max(count(reservation.participantes ?? reservation.Participantes), sum(reservation.participantesPorTipo),
    reservation.pixCorrecaoPendente === true ? count(reservation.capacidadeParticipantesEmCorrecao) : 0,
    count(reservation.adultos) + count(reservation.bariatrica) + count(reservation.criancas) + count(reservation.naoPagante ?? reservation.naoPagantes));
  if (groups.length) {
    const matching = groups.filter((group) => ids(group?.pacoteIds).includes(packageId));
    const grouped = matching.reduce((total, group) => total + Math.max(count(group.participantes), sum(group.participantesPorTipo)), 0);
    return groups.length === 1 && matching.length ? Math.max(grouped, declared) : grouped;
  }
  return declared;
};

export class ReservationCapacityError extends Error {
  readonly status = 409;
  constructor(public readonly code: string, message: string) { super(message); }
}

export const validarCapacidadeReserva = (reservation: Data, packages: Data[], combos: Data[], day: Data, others: Data[],
  options: { now?: Date; confirmacao?: boolean } = {}) => {
  const now = options.now ?? new Date();
  const clock = relogioReserva(now);
  const date = String(reservation.data ?? reservation.Data ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(`${date}T12:00:00Z`))
    || new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date) throw new ReservationCapacityError("BOOKING_DATE_INVALID", "Escolha uma data de visita válida.");
  const selected = pacoteIdsCapacidade(reservation, packages, combos);
  if (!selected.length || selected.some((id) => !packages.some((pack) => pack.id === id))) {
    throw new ReservationCapacityError("BOOKING_PACKAGE_INVALID", "Atualize as atividades da reserva antes de pagar.");
  }
  const alreadyHeld = options.confirmacao && reservaContaParaDisponibilidade(reservation, now.getTime());
  if (!options.confirmacao && date < clock.data) throw new ReservationCapacityError("BOOKING_TIME_UNAVAILABLE", "A data da visita já passou. Escolha outra data.");
  if (day.fechado === true && !alreadyHeld) throw new ReservationCapacityError("BOOKING_SLOT_CLOSED", "Esta data não está aceitando novas reservas.");
  for (const id of selected) {
    const pack = packages.find((item) => item.id === id)!;
    const name = String(pack.nome || "atividade selecionada");
    const interval = pack.modoHorario === "intervalo";
    const selectedTime = normalizarHorarioCapacidade(reservation.horariosPorPacote?.[id] ?? reservation.horario ?? reservation.Horario);
    const requested = participantesCapacidade(reservation, id);
    if (requested <= 0) throw new ReservationCapacityError("BOOKING_PARTICIPANTS_INVALID", `Informe os participantes de ${name}.`);
    if (!alreadyHeld && (pack.ativo === false || pack.datasBloqueadas?.includes(date)
      || (pack.dias?.length && !pack.dias.map(Number).includes(new Date(`${date}T12:00:00Z`).getUTCDay())))) {
      throw new ReservationCapacityError("BOOKING_SLOT_CLOSED", `${name} não está disponível nesta data.`);
    }
    if (!interval) {
      if (!selectedTime || !ids(pack.horarios).map(normalizarHorarioCapacidade).includes(selectedTime)) {
        throw new ReservationCapacityError("BOOKING_TIME_INVALID", `Escolha um horário válido para ${name}.`);
      }
      if (!alreadyHeld && day.horarios?.[`${date}-${id}-${selectedTime}`] === false) {
        throw new ReservationCapacityError("BOOKING_SLOT_CLOSED", `O horário ${selectedTime} de ${name} está fechado. Escolha outro horário.`);
      }
      if (!options.confirmacao && date === clock.data && minute(selectedTime) <= clock.minutos) {
        throw new ReservationCapacityError("BOOKING_TIME_UNAVAILABLE", `O horário ${selectedTime} de ${name} já passou. Escolha outro horário.`);
      }
    } else if (!options.confirmacao) {
      const end = normalizarHorarioCapacidade(pack.horarioFim || "16:00");
      const start = normalizarHorarioCapacidade(pack.horarioInicio || "09:00");
      if (selectedTime && (minute(selectedTime) < minute(start) || minute(selectedTime) > Math.min(minute(end), 900))) {
        throw new ReservationCapacityError("BOOKING_TIME_UNAVAILABLE", `Escolha uma entrada dentro do funcionamento de ${name}.`);
      }
      if (date === clock.data && clock.minutos >= Math.min(minute(end), 900)) {
        throw new ReservationCapacityError("BOOKING_TIME_UNAVAILABLE", `O período de entrada de ${name} já terminou hoje.`);
      }
    }
    const limit = Number(pack.limite ?? 0);
    if (!Number.isSafeInteger(limit) || limit < 0) throw new ReservationCapacityError("BOOKING_CAPACITY_INVALID", "Não foi possível conferir a capacidade. Tente novamente em instantes.");
    if (limit === 0) continue;
    const extra = day.vagasExtras ?? {};
    const capacity = limit + count(extra[`geral::${date}`]) + count(extra[`${date}-${id}`])
      + (interval ? 0 : count(extra[`geral::${date}::${selectedTime}`]) + count(extra[`${date}-${id}-${selectedTime}`]));
    const occupied = others.reduce((total, other) => {
      if (!reservaContaParaDisponibilidade({ ...other, status: other.status ?? other.Status }, now.getTime())
        || !pacoteIdsCapacidade(other, packages, combos).includes(id)) return total;
      const otherTime = normalizarHorarioCapacidade(other.horariosPorPacote?.[id] ?? other.horario ?? other.Horario);
      return total + (interval || otherTime === selectedTime ? participantesCapacidade(other, id) : 0);
    }, 0);
    if (requested > Math.max(0, capacity - occupied)) throw new ReservationCapacityError("BOOKING_CAPACITY_EXCEEDED",
      `Não há vagas suficientes para ${name}${interval ? " nesta data" : ` às ${selectedTime}`}. Restam ${Math.max(0, capacity - occupied)} vaga(s). Escolha outro horário ou data.`);
  }
};

export const conferirCapacidadeNaTransacao = async (db: FirebaseFirestore.Firestore, tx: FirebaseFirestore.Transaction,
  reservationId: string, reservation: Data, options: { now?: Date; confirmacao?: boolean } = {}) => {
  const date = String(reservation.data ?? reservation.Data ?? "");
  const dayRef = db.collection("disponibilidade").doc(date);
  const [packs, combos, day, current, legacy] = await Promise.all([
    tx.get(db.collection("pacotes")), tx.get(db.collection("combos")), tx.get(dayRef),
    tx.get(db.collection("reservas").where("data", "==", date)), tx.get(db.collection("reservas").where("Data", "==", date)),
  ]);
  const others = [...new Map([...current.docs, ...legacy.docs].filter((doc) => doc.id !== reservationId).map((doc) => [doc.id, doc.data()])).values()];
  validarCapacidadeReserva(reservation, packs.docs.map((doc) => ({ id: doc.id, ...doc.data() })),
    combos.docs.map((doc) => ({ id: doc.id, ...doc.data() })), day.data() || {}, others, options);
  return dayRef;
};

// The day document is shared with rescheduling and availability edits. Updating
// it makes concurrent checkouts retry before either can take the same last seat.
export const salvarReservaComCapacidade = async (reservationId: string, reservation: Data,
  dependencies: { db?: FirebaseFirestore.Firestore | null; now?: Date } = {}) => {
  const db = dependencies.db === undefined ? obterFirestoreAdmin() : dependencies.db;
  if (!db) throw new Error("FIREBASE_ADMIN_UNAVAILABLE");
  const now = dependencies.now ?? new Date();
  return db.runTransaction(async (tx) => {
    const ref = db.collection("reservas").doc(reservationId);
    const existing = await tx.get(ref);
    if (existing.exists && reservaEstaConfirmada(existing.data())) return reservationId;
    const data = existing.exists ? existing.data()! : reservation;
    const dayRef = await conferirCapacidadeNaTransacao(db, tx, reservationId, data, { now });
    const holdUntil = validadeCapacidadePix(undefined, String(data.data ?? data.Data), now);
    const revision = (await tx.get(dayRef)).data()?.checkoutCapacityRevision;
    tx.set(dayRef, { checkoutCapacityRevision: count(revision) + 1 }, { merge: true });
    if (existing.exists) tx.update(ref, { capacidadeReservadaAte: data.capacidadeReservadaAte ?? holdUntil });
    else tx.create(ref, { ...adminValue(reservation), capacidadeReservadaAte: holdUntil });
    return reservationId;
  });
};

export const validadeCapacidadePix = (expiration: unknown, visitDate: string, now = new Date()) => {
  const raw = typeof expiration === "string" ? expiration.trim() : "";
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? `${raw}T23:59:59.999-03:00`
    : /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(raw)
      ? `${raw.replace(" ", "T")}-03:00` : raw;
  const parsed = normalized ? new Date(normalized) : new Date(NaN);
  if (Number.isFinite(parsed.getTime())) return parsed;
  // Match the charge's UTC dueDate, with one extra day for reconciliation.
  // A provider outage must not hold a visit several months into the future.
  const fallback = new Date(`${now.toISOString().slice(0, 10)}T23:59:59.999-03:00`).getTime() + 86_400_000;
  return new Date(Math.min(fallback, new Date(`${visitDate}T23:59:59.999-03:00`).getTime()));
};
