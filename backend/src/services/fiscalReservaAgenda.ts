import { str } from './fiscalDocument';

const horarioLocal = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
});
export const diaDaAgendaFiscal = (agora = new Date()) => horarioLocal.format(agora);

const horario = (valor: unknown) => {
  const match = /^(\d{1,2})(?:[:h](\d{2})|h)$/i.exec(str(valor, 20));
  return match && Number(match[1]) < 24 && Number(match[2] ?? 0) < 60
    ? `${match[1].padStart(2, '0')}:${match[2] ?? '00'}` : undefined;
};

export function horarioFiscalReserva(reserva: FirebaseFirestore.DocumentData, aberturaTrilha?: string) {
  const horariosPacotes = Object.values(reserva.horariosPorPacote ?? {}).map(horario).filter((valor): valor is string => !!valor);
  return horario(reserva.horario) ?? horariosPacotes.sort().pop() ?? horario(aberturaTrilha);
}

export function instanteFiscalReserva(reserva: FirebaseFirestore.DocumentData, hora: string | undefined) {
  if (typeof reserva.data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(reserva.data) || !hora) return undefined;
  const instante = Date.parse(`${reserva.data}T${hora}:00-03:00`);
  return Number.isFinite(instante) && diaDaAgendaFiscal(new Date(instante)) === reserva.data ? instante : undefined;
}

export const chaveAgendaFiscal = (reserva: FirebaseFirestore.DocumentData) => JSON.stringify([
  reserva.data, reserva.horario, Object.entries(reserva.horariosPorPacote ?? {}).sort(([a], [b]) => a.localeCompare(b)),
]);
