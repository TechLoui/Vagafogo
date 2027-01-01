const localDate = (now: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(now);

export function normalizarDataNascimento(value: unknown, now = new Date()): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  const iso = br ? `${br[3]}-${br[2]}-${br[1]}` : text;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const parsed = new Date(`${iso}T12:00:00Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== iso) return undefined;
  const today = localDate(now);
  if (iso > today || Number(iso.slice(0, 4)) < Number(today.slice(0, 4)) - 120) return undefined;
  return iso;
}

export function aniversarioNoPeriodo(value: unknown, period: 'day' | 'month', now = new Date()): boolean {
  const birthday = normalizarDataNascimento(value, now);
  const today = localDate(now);
  return Boolean(birthday && (period === 'month' ? birthday.slice(5, 7) === today.slice(5, 7) : birthday.slice(5) === today.slice(5)));
}
