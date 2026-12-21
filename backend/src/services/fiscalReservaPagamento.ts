import { digits, documentoValido, FiscalError, safeId, str } from './fiscalDocument';

export const cnpjAsaas = '19540550000121';
export const mensagemAsaasAnterior = 'Não foi possível verificar a cobrança no Asaas.';
type PagamentoConfirmado = { centavos: number; billingType: string; pixTransaction?: string };
const pagamentoAsaasPorCartao = (forma: string) => forma === 'CREDIT_CARD' || forma === 'DEBIT_CARD';
export const referenciaAsaasFiscal = (valor: unknown): valor is string => typeof valor === 'string' && /^pay_[a-zA-Z0-9_-]{1,28}$/.test(valor);
const autorizacaoValida = (codigo: string) => /^[A-Za-z0-9_-]{1,32}$/.test(codigo) && !/^\d{13,19}$/.test(codigo);
const cnpjValido = (cnpj: string) => cnpj.length === 14 && documentoValido(cnpj);

class ConsultaAsaasFiscalError extends FiscalError {
  constructor(readonly httpStatus: number | undefined, mensagem: string) {
    super(mensagem, httpStatus === undefined || httpStatus === 429 || httpStatus >= 500 ? 503 : 409);
  }
}

export const pagamentoDaReserva = (reserva: Record<string, unknown>) => reserva.asaasPaymentId ?? reserva.pagamentoId;
export const centavosDaReserva = (valor: unknown) => typeof valor === 'number' && Number.isFinite(valor) && valor > 0
  ? Math.round(valor * 100) : 0;

export async function consultarAsaasFiscal(path: string, mensagem: string): Promise<Record<string, any>> {
  const key = process.env.ASAAS_API_KEY?.trim();
  if (!key) throw new FiscalError('A conexão com o Asaas está indisponível.', 503);
  const response = await fetch(`https://api.asaas.com/v3/${path}`, {
    headers: { accept: 'application/json', access_token: key, 'User-Agent': 'Vagafogo-Fiscal/1.0' },
    signal: AbortSignal.timeout(10_000), redirect: 'error',
  }).catch(() => null);
  if (!response?.ok) throw new ConsultaAsaasFiscalError(response?.status, mensagem);
  return response.json();
}

export async function verificarPagamentoReserva(id: string, reserva: Record<string, unknown>, pagamentoId: string): Promise<PagamentoConfirmado> {
  if (!safeId(pagamentoId) || !pagamentoId.startsWith('pay_') || pagamentoDaReserva(reserva) !== pagamentoId || reserva.status !== 'pago') {
    throw new FiscalError('A reserva precisa estar paga e vinculada à cobrança atual do Asaas.', 409);
  }
  if (reserva.pixCorrecaoPendente === true) throw new FiscalError('A cobrança PIX está sendo ajustada.', 503);
  const pagamento = await consultarAsaasFiscal(`payments/${pagamentoId}`, 'Não foi possível consultar a cobrança da reserva no Asaas.');
  const total = centavosDaReserva(reserva.valor);
  if (pagamento.id !== pagamentoId || pagamento.externalReference !== id || !['CONFIRMED', 'RECEIVED'].includes(pagamento.status)
    || pagamento.deleted === true || (Array.isArray(pagamento.refunds) && pagamento.refunds.length > 0)
    || !total || centavosDaReserva(pagamento.value) !== total) {
    throw new FiscalError('O Asaas não confirmou o pagamento integral desta reserva. Confira valor, vínculo e possíveis estornos.', 409);
  }
  return { billingType: typeof pagamento.billingType === 'string' ? pagamento.billingType : '', centavos: total,
    ...(safeId(pagamento.pixTransaction) ? { pixTransaction: pagamento.pixTransaction } : {}) };
}

export async function obterVinculoReserva(pagamentoId: string, pago: PagamentoConfirmado) {
  const pix = pago.billingType === 'PIX';
  if (!pix && !pagamentoAsaasPorCartao(pago.billingType)) return;
  const mensagem = 'O Asaas confirmou o pagamento, mas a consulta ao comprovante está indisponível.';
  let erroTemporario: FiscalError | undefined;
  const consultar = (path: string) => consultarAsaasFiscal(path, mensagem).catch(error => {
    if (!(error instanceof ConsultaAsaasFiscalError)) throw error;
    if (error.status >= 500) erroTemporario = error;
    return undefined;
  });
  const info = await consultar(`payments/${pagamentoId}/billingInfo`);
  const meio = pix ? info?.pix : info?.creditCard;
  let cnpj = digits(meio?.cnpjCredenciadora || meio?.acquirerCnpj);
  let autorizacao = str(pix ? meio?.endToEndIdentifier : meio?.authorizationCode, 33);
  const endToEndValido = (codigo: string) => /^E[A-Za-z0-9]{31}$/.test(codigo);
  if (pix) {
    if (!endToEndValido(autorizacao) && pago.pixTransaction) {
      const transacao = await consultar(`pix/transactions/${pago.pixTransaction}`);
      if (transacao?.id === pago.pixTransaction && transacao.payment === pagamentoId && transacao.status === 'DONE'
        && centavosDaReserva(transacao.value) === pago.centavos && !Number(transacao.refundedValue || 0)) {
        autorizacao = str(transacao.endToEndIdentifier, 33);
        cnpj = digits(transacao.cnpjCredenciadora || transacao.acquirerCnpj) || cnpj;
      }
    }
    if (!endToEndValido(autorizacao)) {
      if (erroTemporario) throw erroTemporario;
      return;
    }
  } else if (!autorizacaoValida(autorizacao) || (/^pay_/i.test(autorizacao) && autorizacao !== pagamentoId)) {
    // A reserva já teve a cobrança, o valor e a confirmação validados no Asaas.
    if (!referenciaAsaasFiscal(pagamentoId)) return;
    autorizacao = pagamentoId;
  }
  return { cnpj: cnpjValido(cnpj) ? cnpj : cnpjAsaas, autorizacao };
}
