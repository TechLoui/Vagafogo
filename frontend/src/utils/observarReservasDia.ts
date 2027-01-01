import { collection, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import type { DocumentData, Firestore } from 'firebase/firestore';

const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const normalizarDia = (value: unknown): string => {
  if (typeof value === 'string') {
    const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
    if (iso) return iso[1];
    const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(value.trim());
    return br ? `${br[3]}-${br[2]}-${br[1]}` : '';
  }
  const date = value instanceof Date ? value : (value as { toDate?: () => Date })?.toDate?.();
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(dateFormatter.formatToParts(date).map((part) => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
};

// The agenda and the editor must read the same historical date formats as the
// server. A failed query must not turn an occupied day into an empty agenda.
export function observarReservasDia<T extends DocumentData>(db: Firestore, date: string,
  update: (reservations: T[], added: T[]) => void, fail: (error: Error) => void) {
  const start = new Date(`${date}T00:00:00-03:00`);
  const end = new Date(start.getTime() + 86_400_000);
  const next = new Date(`${date}T12:00:00Z`); next.setUTCDate(next.getUTCDate() + 1);
  const nextDate = next.toISOString().slice(0, 10);
  const br = `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;
  const base = collection(db, 'reservas');
  const queries = ['data', 'Data'].flatMap((field) => [
    query(base, where(field, '>=', date), where(field, '<', nextDate)),
    query(base, where(field, '>=', Timestamp.fromDate(start)), where(field, '<', Timestamp.fromDate(end))),
    query(base, where(field, '==', br)),
  ]);
  const batches: (T[] | undefined)[] = queries.map(() => undefined);
  const seen = new Set<string>();
  let initialized = false;
  const stops = queries.map((request, index) => onSnapshot(request, (snapshot) => {
    batches[index] = snapshot.docs.flatMap((doc) => {
      const raw = doc.data();
      if (normalizarDia(raw.data ?? raw.Data) !== date) return [];
      return [{ ...raw, id: doc.id, data: date, horario: raw.horario ?? raw.Horario,
        status: raw.status ?? raw.Status, nome: raw.nome ?? raw.Nome, cpf: raw.cpf ?? raw.CPF,
        telefone: raw.telefone ?? raw.Telefone, email: raw.email ?? raw.Email,
        atividade: raw.atividade ?? raw.Atividade, chegou: raw.chegou === true } as unknown as T];
    });
    if (batches.some((batch) => batch === undefined)) return;
    const merged = [...new Map(batches.flatMap((batch) => batch ?? []).map((item) => [String(item.id), item])).values()];
    const added = initialized ? merged.filter((item) => !seen.has(String(item.id))) : [];
    merged.forEach((item) => seen.add(String(item.id)));
    initialized = true;
    update(merged, added);
  }, fail));
  return () => stops.forEach((stop) => stop());
}
