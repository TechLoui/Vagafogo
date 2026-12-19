import { FiscalError, safeId } from './fiscalDocument';

export const pagamentoDaReserva = (reserva: Record<string, unknown>) => reserva.asaasPaymentId ?? reserva.pagamentoId;
export const centavosDaReserva = (valor: unknown) => typeof valor === 'number' && Number.isFinite(valor) && valor > 0
  ? Math.round(valor * 100) : 0;

export async function consultarAsaasFiscal(path: string): Promise<Record<string, any>> {
  const key = process.env.ASAAS_API_KEY?.trim();
  if (!key) throw new FiscalError('A conexão com o Asaas está indisponível.', 503);
  const response = await fetch(`https://api.asaas.com/v3/${path}`, {
    headers: { accept: 'application/json', access_token: key, 'User-Agent': 'Vagafogo-Fiscal/1.0' },
    signal: AbortSignal.timeout(10_000), redirect: 'error',
  }).catch(() => null);
  if (!response?.ok) throw new FiscalError('Não foi possível verificar a cobrança no Asaas.', response?.status === 404 ? 409 : 503);
  return response.json();
}

export async function verificarPagamentoReserva(id: string, reserva: Record<string, unknown>, pagamentoId: string): Promise<{ centavos: number; billingType: string }> {
  if (!safeId(pagamentoId) || !pagamentoId.startsWith('pay_') || pagamentoDaReserva(reserva) !== pagamentoId || reserva.status !== 'pago') {
    throw new FiscalError('A reserva precisa estar paga e vinculada à cobrança atual do Asaas.', 409);
  }
  if (reserva.pixCorrecaoPendente === true) throw new FiscalError('A cobrança PIX está sendo ajustada.', 503);
  const pagamento = await consultarAsaasFiscal(`payments/${pagamentoId}`);
  const total = centavosDaReserva(reserva.valor);
  if (pagamento.id !== pagamentoId || pagamento.externalReference !== id || !['CONFIRMED', 'RECEIVED'].includes(pagamento.status)
    || pagamento.deleted === true || (Array.isArray(pagamento.refunds) && pagamento.refunds.length > 0)
    || !total || centavosDaReserva(pagamento.value) !== total) {
    throw new FiscalError('O Asaas não confirmou o pagamento integral desta reserva. Confira valor, vínculo e possíveis estornos.', 409);
  }
  return { billingType: typeof pagamento.billingType === 'string' ? pagamento.billingType : '', centavos: total };
}
