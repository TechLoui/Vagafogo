import { normalizarDataDisparo } from "./whatsappDispatchDate";

type Options = { transaction?: FirebaseFirestore.Transaction; collectionName?: string };
const validDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(`${value}T12:00:00Z`))
  && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;

/** Read every supported historical storage format before calculating seats.
 * The administrator has always included Timestamp dates; availability must
 * use the same population, also inside a Firestore transaction. */
export const consultarReservasPeriodo = async (db: FirebaseFirestore.Firestore, start: string, end: string, options: Options = {}) => {
  if (!validDate(start) || !validDate(end) || end <= start) throw new Error("BOOKING_DATE_RANGE_INVALID");
  const days: string[] = [];
  for (const date = new Date(`${start}T12:00:00Z`); date.toISOString().slice(0, 10) < end; date.setUTCDate(date.getUTCDate() + 1)) {
    if (days.length >= 32) throw new Error("BOOKING_DATE_RANGE_TOO_LARGE");
    const iso = date.toISOString().slice(0, 10);
    days.push(`${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`);
  }
  const collection = db.collection(options.collectionName || "reservas");
  const read = (query: FirebaseFirestore.Query) => options.transaction ? options.transaction.get(query) : query.get();
  const queries: Promise<FirebaseFirestore.QuerySnapshot>[] = [];
  for (const field of ["data", "Data"]) {
    queries.push(read(collection.where(field, ">=", start).where(field, "<", end)));
    queries.push(read(collection.where(field, ">=", new Date(`${start}T00:00:00-03:00`)).where(field, "<", new Date(`${end}T00:00:00-03:00`))));
    for (let i = 0; i < days.length; i += 10) {
      const chunk = days.slice(i, i + 10);
      queries.push(read(collection.where(field, chunk.length === 1 ? "==" : "in", chunk.length === 1 ? chunk[0] : chunk)));
    }
  }
  const snapshots = await Promise.all(queries);
  const unique = new Map<string, FirebaseFirestore.QueryDocumentSnapshot>();
  for (const snapshot of snapshots) for (const document of snapshot.docs) {
    const raw = document.data();
    const date = normalizarDataDisparo(raw.data ?? raw.Data);
    if (date >= start && date < end) unique.set(document.id, document);
  }
  return { docs: [...unique.values()], size: unique.size, empty: unique.size === 0 };
};

export const consultarReservasDia = (db: FirebaseFirestore.Firestore, date: string, options: Options = {}) => {
  if (!validDate(date)) throw new Error("BOOKING_DATE_INVALID");
  const next = new Date(`${date}T12:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return consultarReservasPeriodo(db, date, next.toISOString().slice(0, 10), options);
};
