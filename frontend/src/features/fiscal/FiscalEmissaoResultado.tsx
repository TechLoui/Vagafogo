import { useEffect, useRef, useState } from 'react';
import { LuArrowRight, LuCircleAlert, LuCircleCheck, LuClock3, LuDownload, LuFileCode2, LuPencil, LuRefreshCw, LuX } from 'react-icons/lu';
import { FiscalIcon } from './FiscalHeading';
import type { FiscalRequest, ModeloFiscal } from './FiscalBalcao';
import { baixarDocumentoFiscal, verificarOperacaoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';

export type RetornoEmissao =
  | { tipo: 'enviando' }
  | { tipo: 'registrada'; id: string }
  | { tipo: 'erro'; mensagem: string; fase: 'revisao' | 'confirmacao' | 'incerta' };

const estados = {
  autorizada: ['Nota emitida com sucesso', 'A nota foi autorizada. Baixe o PDF e o XML abaixo.'],
  rejeitada: ['Nota rejeitada', 'Revise o motivo abaixo e corrija os dados. Mantenha a referência da venda.'],
  falhou: ['Não foi possível emitir', 'Revise o motivo abaixo e confira os dados antes de enviar.'],
  denegada: ['Nota denegada', 'Consulte o retorno da operação em Acompanhamento.'],
  falha_emissor: ['Falha no emissor', 'Consulte a situação em Acompanhamento antes de tentar outra emissão.'],
  cancelada: ['Nota cancelada', 'Consulte a operação em Acompanhamento.'],
  incerto: ['Envio a confirmar', 'Consulte a situação desta operação antes de tentar emitir novamente.'],
} as const;
const dinheiro = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

type Props = {
  request: FiscalRequest;
  retorno: RetornoEmissao;
  modelo: ModeloFiscal;
  modeloLabel: string;
  ambiente: 'producao' | 'homologacao';
  total: number;
  referencia?: string;
  onAcompanhar: (filtro?: string) => void;
  onCorrigir: () => void;
  onClose: () => void;
};

export function FiscalEmissaoResultado({ request, retorno, modelo, modeloLabel, ambiente, total, referencia, onAcompanhar, onCorrigir, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [operacao, setOperacao] = useState<OperacaoFiscal>();
  const [verificando, setVerificando] = useState(false);
  const [download, setDownload] = useState<FormatoFiscal>();
  const [erroAcao, setErroAcao] = useState('');
  const [tempoEsgotado, setTempoEsgotado] = useState(false);
  const id = retorno.tipo === 'registrada' ? retorno.id : undefined;
  const estado = operacao?.estado;
  const aguardando = !estado || ['pronto', 'enviando', 'pendente'].includes(estado);
  const enviando = retorno.tipo === 'enviando';

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  useEffect(() => {
    if (!id || !aguardando || verificando || tempoEsgotado) return;
    const controller = new AbortController();
    const limite = Date.now() + 45_000;
    let timer: ReturnType<typeof setTimeout>;
    const encerrar = setTimeout(() => {
      controller.abort();
      setTempoEsgotado(true);
    }, 45_000);
    async function consultar() {
      try {
        const response = await request('emissao/pedidos', { signal: controller.signal });
        const { operacoes }: { operacoes?: OperacaoFiscal[] } = await response.json();
        if (controller.signal.aborted) return;
        const atual = operacoes?.find(item => item.id === id);
        if (atual) setOperacao(atual);
      } catch {
        // A fila segue ativa. A consulta pode ser repetida sem reenviar a nota.
      }
      if (!controller.signal.aborted && Date.now() < limite) timer = setTimeout(() => void consultar(), 2500);
    }
    void consultar();
    return () => { controller.abort(); clearTimeout(timer); clearTimeout(encerrar); };
  }, [id, aguardando, request, tempoEsgotado, verificando]);

  async function verificar() {
    if (!id || verificando) return;
    setVerificando(true);
    setErroAcao('');
    try {
      setOperacao(await verificarOperacaoFiscal(request, id));
    } catch (error) {
      setErroAcao(error instanceof Error ? error.message : 'Não foi possível consultar a situação agora.');
    } finally {
      setVerificando(false);
    }
  }

  async function baixar(formato: FormatoFiscal) {
    if (!operacao?.notaId || download) return;
    setDownload(formato);
    setErroAcao('');
    try {
      await baixarDocumentoFiscal(request, operacao.modelo || modelo, operacao.notaId, formato);
    } catch (error) {
      const detalhe = error instanceof Error ? ` ${error.message}` : '';
      setErroAcao(`Falha ao baixar o ${formato.toUpperCase()}.${detalhe} Tente novamente ou consulte Acompanhamento.`);
    } finally {
      setDownload(undefined);
    }
  }

  const autorizada = estado === 'autorizada';
  const corrigivel = estado === 'falhou' || estado === 'rejeitada';
  const retornoOperacao = estado ? estados[estado as keyof typeof estados] : undefined;
  const [titulo, detalhe] = retorno.tipo === 'erro' ? [
    retorno.fase === 'incerta' ? 'Envio a confirmar' : retorno.fase === 'revisao' ? 'Revise os dados da nota' : 'Não foi possível enviar a nota',
    retorno.fase === 'incerta' ? 'Confira Acompanhamento antes de tentar emitir novamente.' : 'Confira a mensagem abaixo para prosseguir.',
  ] : retornoOperacao ?? (enviando
    ? ['Registrando a emissão', 'Aguarde enquanto o painel envia a confirmação.']
    : ['Aguardando autorização', tempoEsgotado ? 'A nota ainda está em processamento. Verifique a situação ou siga para Acompanhamento.' : 'O painel está consultando o retorno desta emissão.']);
  const error = retorno.tipo === 'erro' ? retorno.mensagem : operacao?.motivo;
  const tom = autorizada ? 'success' : (aguardando && retorno.tipo !== 'erro') || estado === 'incerto' || (retorno.tipo === 'erro' && retorno.fase === 'incerta') ? 'pending' : 'error';
  const StatusIcon = tom === 'success' ? LuCircleCheck : tom === 'pending' ? LuClock3 : LuCircleAlert;
  const filtro = operacao?.referenciaVenda || referencia || id;

  return <dialog ref={dialog} className="fiscal-result" data-status={tom} aria-labelledby="fiscal-result-title" aria-describedby="fiscal-result-detail"
    onCancel={event => { event.preventDefault(); if (!enviando) onClose(); }}>
    <div className="fiscal-result-head">
      <FiscalIcon icon={StatusIcon} />
      <div aria-live="polite"><h2 id="fiscal-result-title">{titulo}</h2><p id="fiscal-result-detail">{detalhe}</p></div>
      <button className="fiscal-result-close" type="button" aria-label="Fechar retorno da emissão" disabled={enviando} onClick={onClose}><LuX aria-hidden="true" /></button>
    </div>
    <dl className="fiscal-result-summary">
      <div><dt>Documento</dt><dd>{modeloLabel}</dd></div>
      <div><dt>Ambiente</dt><dd>{ambiente === 'producao' ? 'Produção' : 'Homologação · sem valor fiscal'}</dd></div>
      <div><dt>Total</dt><dd>{dinheiro.format(total / 100)}</dd></div>
      {(operacao?.referenciaVenda || referencia) && <div><dt>Referência da venda</dt><dd>{operacao?.referenciaVenda || referencia}</dd></div>}
    </dl>
    {error && <p className={tom === 'error' ? 'fiscal-alert' : 'fiscal-notice'}>{error}</p>}
    {erroAcao && <p className="fiscal-alert" role="alert">{erroAcao}</p>}
    {autorizada && operacao?.notaId && <div className="fiscal-result-downloads" role="group" aria-label="Arquivos da nota">
      <button type="button" className="fiscal-primary" disabled={!!download} onClick={() => void baixar('pdf')}><LuDownload aria-hidden="true" /> {download === 'pdf' ? 'Baixando PDF…' : 'Baixar PDF'}</button>
      <button type="button" disabled={!!download} onClick={() => void baixar('xml')}><LuFileCode2 aria-hidden="true" /> {download === 'xml' ? 'Baixando XML…' : 'Baixar XML'}</button>
    </div>}
    {!enviando && <div className="fiscal-result-actions">
      {corrigivel && <button type="button" onClick={onCorrigir}><LuPencil aria-hidden="true" /> Corrigir dados</button>}
      {id && (aguardando || estado === 'incerto') && <button type="button" disabled={verificando} onClick={() => void verificar()}><LuRefreshCw aria-hidden="true" /> {verificando ? 'Verificando…' : 'Verificar situação'}</button>}
      {retorno.tipo === 'erro' && retorno.fase !== 'incerta' && <button type="button" onClick={onClose}>Voltar à nota</button>}
      <button type="button" onClick={() => onAcompanhar(filtro)}>Ver acompanhamento <LuArrowRight aria-hidden="true" /></button>
    </div>}
  </dialog>;
}
