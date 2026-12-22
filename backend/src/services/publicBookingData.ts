import { createHash } from "crypto";
import { obterFirestoreAdmin } from "./firebaseAdmin";
import { reservaContaParaOcupacao } from "./reservaStatus";

type RecordData = Record<string, any>;
export type PublicOccupancy = { pacoteIds: string[]; horario: string; participantes: number };

const number = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
};
const mapTotal = (value: unknown) => value && typeof value === "object" && !Array.isArray(value)
  ? Object.values(value).reduce<number>((total, amount) => total + number(amount), 0) : 0;
const normalize = (value: unknown) => String(value ?? "").normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
const packageIds = (reservation: RecordData, packages: RecordData[]) => {
  const ids = [
    ...(Array.isArray(reservation.pacoteIds) ? reservation.pacoteIds : []),
    ...(Array.isArray(reservation.gruposParticipacao) ? reservation.gruposParticipacao.flatMap((group: RecordData) =>
      Array.isArray(group?.pacoteIds) ? group.pacoteIds : group?.tipo === "pacote" ? [group.refId] : []) : []),
  ].filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(id));
  if (ids.length) return [...new Set(ids)];
  const activity = normalize(reservation.atividade);
  return packages.filter((pack) => pack.id && normalize(pack.nome) && activity.includes(normalize(pack.nome)))
    .map((pack) => String(pack.id));
};

// Public clients need occupancy, never customer records, contact details or IDs.
export const resumirOcupacaoPublica = (reservations: RecordData[], packages: RecordData[] = []): PublicOccupancy[] => {
  const buckets = new Map<string, PublicOccupancy>();
  for (const reservation of reservations) {
    if (!reservaContaParaOcupacao(reservation)) continue;
    for (const id of packageIds(reservation, packages)) {
      const groups = Array.isArray(reservation.gruposParticipacao) ? reservation.gruposParticipacao : [];
      const grouped = groups.reduce((total: number, group: RecordData) =>
        Array.isArray(group?.pacoteIds) && group.pacoteIds.includes(id)
          ? total + Math.max(mapTotal(group.participantesPorTipo), number(group.participantes)) : total, 0);
      const amount = grouped || Math.max(mapTotal(reservation.participantesPorTipo), number(reservation.participantes),
        number(reservation.adultos) + number(reservation.criancas) + number(reservation.bariatrica) + number(reservation.naoPagante));
      if (amount <= 0) continue;
      const rawTime = String(reservation.horariosPorPacote?.[id] ?? reservation.horario ?? reservation.Horario ?? "").trim();
      const time = /^(?:[01]?\d|2[0-3]):[0-5]\d$/.test(rawTime) ? rawTime.padStart(5, "0") : "";
      const key = `${id}__${time}`;
      const bucket = buckets.get(key) ?? { pacoteIds: [id], horario: time, participantes: 0 };
      bucket.participantes += amount;
      buckets.set(key, bucket);
    }
  }
  return [...buckets.values()].sort((a, b) => `${a.pacoteIds[0]}${a.horario}`.localeCompare(`${b.pacoteIds[0]}${b.horario}`));
};

export const publicBookingDateValid = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};

export const consultarOcupacaoPublica = async (date: string) => {
  const db = obterFirestoreAdmin();
  if (!db) throw new Error("FIREBASE_ADMIN_UNAVAILABLE");
  const [reservations, packages] = await Promise.all([
    db.collection("reservas").where("data", "==", date).get(),
    db.collection("pacotes").get(),
  ]);
  return resumirOcupacaoPublica(reservations.docs.map((doc) => doc.data()), packages.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
};

export const codigoConsultaValido = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(value);
export const cpfConsultaValido = (value: string) => {
  if (!/^\d{11}$/.test(value) || /^(\d)\1+$/.test(value)) return false;
  return [9, 10].every((size) => {
    const total = Array.from(value.slice(0, size)).reduce((sum, digit, index) => sum + Number(digit) * (size + 1 - index), 0);
    const remainder = (total * 10) % 11;
    return (remainder === 10 ? 0 : remainder) === Number(value[size]);
  });
};

export const PUBLIC_RESERVATION_LOOKUP_LIMIT = 20;
export const normalizarCpfConsulta = (value: unknown) => typeof value === "string" && value.length <= 30 && /^[\d.\-\s]+$/.test(value)
  ? value.replace(/\D/g, "") : "";
const isoDate = (value: unknown): string | undefined => {
  try {
    const date = value && typeof value === "object" && "toDate" in value && typeof value.toDate === "function" ? value.toDate()
      : value instanceof Date ? value : typeof value === "string" ? new Date(value) : null;
    return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : undefined;
  } catch { return undefined; }
};
export const cpfDoTitular = (reservation: RecordData) => normalizarCpfConsulta(reservation.cpf) || normalizarCpfConsulta(reservation.CPF);
const publicReservationId = (id: string) => `consulta_${createHash("sha256").update("public-reservation-display:v1\0").update(id).digest("hex").slice(0, 24)}`;

export const reservaPublicaDoTitular = (id: string, reservation: RecordData, cpf: string) => {
  if (!cpfConsultaValido(cpf) || cpfDoTitular(reservation) !== cpf) return null;
  const paidAt = isoDate(reservation.dataPagamento);
  return {
    id: publicReservationId(id), atividade: String(reservation.atividade ?? reservation.Atividade ?? "").slice(0, 300), data: String(reservation.data ?? reservation.Data ?? "").slice(0, 30),
    horario: String(reservation.horario ?? reservation.Horario ?? "").slice(0, 30), participantes: number(reservation.participantes ?? reservation.Participantes),
    valor: Number.isFinite(Number(reservation.valor ?? reservation.Valor)) ? Math.max(0, Number(reservation.valor ?? reservation.Valor)) : 0,
    status: String(reservation.status ?? reservation.Status ?? "").slice(0, 40), confirmada: reservation.confirmada === true,
    ...(paidAt ? { dataPagamento: paidAt } : {}),
  };
};

export const localizarReservasPorCpf = async (cpf: string, db: FirebaseFirestore.Firestore | null, colecao = "reservas") => {
  if (!cpfConsultaValido(cpf)) return [];
  if (!db) throw new Error("FIREBASE_ADMIN_UNAVAILABLE");
  const formatted = `${cpf.slice(0, 3)}.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-${cpf.slice(9)}`;
  // Equality queries remain scoped to this CPF, including the two historical field/format variants.
  // Sort before limiting: limiting by document ID would hide recent visits for returning customers.
  const snapshots = await Promise.all(["cpf", "CPF"].flatMap((field) => [cpf, formatted]
    .map((value) => db.collection(colecao).where(field, "==", value).get())));
  const unique = new Map<string, RecordData>();
  for (const snapshot of snapshots) for (const document of snapshot.docs) {
    const raw = document.data();
    if (cpfDoTitular(raw) === cpf) unique.set(document.id, raw);
  }
  const recent = (raw: RecordData) => isoDate(raw.criadoEm ?? raw.CriadoEm ?? raw.createdAt ?? raw.dataCriacao)
    ?? isoDate(raw.data ?? raw.Data) ?? "";
  return [...unique].sort(([leftId, left], [rightId, right]) => recent(right).localeCompare(recent(left)) || leftId.localeCompare(rightId));
};

export const consultarReservasPublicasTitular = async (cpfValue: unknown, db = obterFirestoreAdmin()) => {
  const cpf = normalizarCpfConsulta(cpfValue);
  return (await localizarReservasPorCpf(cpf, db))
    .slice(0, PUBLIC_RESERVATION_LOOKUP_LIMIT).flatMap(([id, raw]) => {
      const reservation = reservaPublicaDoTitular(id, raw, cpf);
      return reservation ? [reservation] : [];
    });
};
