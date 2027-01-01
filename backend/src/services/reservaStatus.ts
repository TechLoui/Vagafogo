type ReservaStatusSnapshot = {
  status?: unknown;
  Status?: unknown;
  confirmada?: unknown;
  naoConsomeDisponibilidade?: unknown;
  capacidadeReservadaAte?: unknown;
};

const STATUS_CONFIRMADOS = new Set([
  "pago",
  "confirmado",
  "paid",
  "confirmed",
  "approved",
  "aprovado",
  "received",
  "recebido",
]);

export const normalizarStatusReserva = (valor?: unknown) =>
  (valor ?? "")
    .toString()
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

export const reservaEstaConfirmada = (reserva?: ReservaStatusSnapshot) => {
  const status = normalizarStatusReserva(reserva?.status);
  if (STATUS_CONFIRMADOS.has(status)) {
    return true;
  }
  if (status) {
    return false;
  }
  return Boolean(reserva?.confirmada);
};

export const reservaNaoConsomeDisponibilidade = (reserva?: ReservaStatusSnapshot) =>
  Boolean(reserva?.naoConsomeDisponibilidade);

export const reservaContaParaOcupacao = (reserva?: ReservaStatusSnapshot) =>
  reservaEstaConfirmada(reserva) && !reservaNaoConsomeDisponibilidade(reserva);

export const reservaContaParaDisponibilidade = (reserva?: ReservaStatusSnapshot, now = Date.now()) => {
  reserva = reserva ? { ...reserva, status: reserva.status ?? reserva.Status } : reserva;
  // Confirmed visitors occupy physical seats, including historical manual
  // exceptions. A flag in a booking must never create additional capacity.
  if (reservaEstaConfirmada(reserva)) return true;
  if (reservaNaoConsomeDisponibilidade(reserva)) return false;
  if (!["aguardando", "aguardando_pagamento", "pending", "processing", "processando", "em_analise", "em_processamento"]
    .includes(normalizarStatusReserva(reserva?.status))) return false;
  const value = reserva?.capacidadeReservadaAte as any;
  const until = value?.toMillis?.() ?? value?.toDate?.()?.getTime?.() ?? (value instanceof Date ? value.getTime() : Date.parse(String(value ?? "")));
  return Number.isFinite(until) && until > now;
};
