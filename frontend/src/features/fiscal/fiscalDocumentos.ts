import type { FiscalRequest, ModeloFiscal } from './FiscalBalcao';

export type OperacaoFiscal = {
  id: string;
  modelo: ModeloFiscal;
  centavos: number;
  estado: string;
  ambiente: string;
  notaId?: string;
  referenciaVenda?: string;
  reservaId?: string;
  reenvioAgendadoPara?: number;
  motivo?: string;
  atualizadoEm: number;
};

export type FormatoFiscal = 'pdf' | 'xml';

export async function verificarOperacaoFiscal(request: FiscalRequest, id: string): Promise<OperacaoFiscal> {
  return (await request(`emissao/pedidos/${id}/verificar`, { method: 'POST' })).json();
}

export async function baixarDocumentoFiscal(request: FiscalRequest, modelo: ModeloFiscal, id: string, formato: FormatoFiscal) {
  const path = modelo === 'nfse'
    ? `notas/${id}/${formato === 'pdf' ? 'danfse' : 'xml'}`
    : `emissao/documentos/${modelo}/${id}/${formato}`;
  const blob = await (await request(path)).blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `${modelo}-${id}.${formato}`;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
