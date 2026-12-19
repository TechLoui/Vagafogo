import { useEffect, useRef, useState } from 'react';
import type { FiscalRequest } from './FiscalBalcao';
import { FiscalGlyph, type FiscalArt } from './FiscalGlyph';
import { FiscalIcon } from './FiscalHeading';
import { baixarDocumentoFiscal, verificarOperacaoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';

export type GrupoIndicador = 'autorizadas' | 'emProcessamento' | 'revisar' | 'valor';
export const indicadores: Record<GrupoIndicador, { label: string; icon: FiscalArt; acao: string; vazio: string }> = {
  autorizadas: { label: 'Autorizadas', icon: 'approved', acao: 'Ver notas', vazio: 'Nenhuma nota autorizada neste período.' },
  emProcessamento: { label: 'Em processamento', icon: 'pending', acao: 'Ver fila', vazio: 'Nenhuma nota em processamento neste período.' },
  revisar: { label: 'Precisam de atenção', icon: 'alert', acao: 'Ver pendências', vazio: 'Nenhuma emissão precisa de atenção neste período.' },
  valor: { label: 'Valor autorizado', icon: 'credits', acao: 'Ver composição', vazio: 'Nenhuma nota compõe o valor autorizado neste período.' },
};
const estados: Record<string, string> = {
  autorizada: 'Autorizada', cancelada: 'Cancelada', pronto: 'Na fila', enviando: 'Enviando',
  pendente: 'Aguardando autorização', rejeitada: 'Rejeitada', falhou: 'Revise os dados',
  denegada: 'Denegada', incerto: 'Envio a confirmar', falha_emissor: 'Falha no emissor',
};
const modelos = { nfce: 'NFC-e', nfse: 'NFS-e', nfe: 'NF-e' };
const dinheiro = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHora = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
type Lista = { operacoes: OperacaoFiscal[]; total: number; pagina: number; limite: number; centavos: number; parcial: boolean };
type Props = {
  grupo: GrupoIndicador; dias: 7 | 30; request: FiscalRequest; reload: number;
  onClose: () => void; onAtualizar: () => void; abrirReserva: (id: string) => void; corrigirNota?: (nota: OperacaoFiscal) => void;
};

export function FiscalIndicador({ grupo, dias, request, reload, onClose, onAtualizar, abrirReserva, corrigirNota }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [pagina, setPagina] = useState(0);
  const [versao, setVersao] = useState(0);
  const [lista, setLista] = useState<Lista>();
  const [carregando, setCarregando] = useState(true);
  const [acao, setAcao] = useState('');
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');
  const { label, icon, vazio } = indicadores[grupo];

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const categoria = grupo === 'valor' ? 'autorizadas' : grupo;
    setCarregando(true);
    setErro('');
    void (async () => {
      try {
        const result = await (await request(`emissao/resumo/operacoes?dias=${dias}&grupo=${categoria}&pagina=${pagina}`, { signal: controller.signal })).json();
        if (!Array.isArray(result.operacoes)) throw new Error('A consulta das emissões está indisponível.');
        if (!controller.signal.aborted) setLista(result);
      } catch (error) {
        if (!controller.signal.aborted) setErro(error instanceof Error ? error.message : 'A consulta das emissões está indisponível.');
      } finally {
        if (!controller.signal.aborted) setCarregando(false);
      }
    })();
    return () => controller.abort();
  }, [request, grupo, dias, pagina, versao, reload]);

  function atualizar() {
    setVersao(value => value + 1);
    onAtualizar();
  }

  async function acaoDaNota(nota: OperacaoFiscal, formato?: FormatoFiscal) {
    if (acao) return;
    setAcao(nota.id);
    setMensagem('');
    setErro('');
    try {
      if (formato && nota.notaId) await baixarDocumentoFiscal(request, nota.modelo, nota.notaId, formato);
      else {
        const atual = await verificarOperacaoFiscal(request, nota.id);
        const extra = atual.estado === 'autorizada' ? ' Os arquivos estão em Autorizadas.' : '';
        setMensagem(`Situação atualizada. ${estados[atual.estado] || 'Consulte o retorno do emissor'}.${extra}`);
        atualizar();
      }
    } catch (error) {
      setErro(error instanceof Error ? error.message : 'Não foi possível concluir a ação.');
    } finally { setAcao(''); }
  }

  return <dialog ref={dialog} className="fiscal-result fiscal-indicator" data-status={grupo === 'revisar' ? 'pending' : undefined}
    aria-labelledby="fiscal-indicator-title" onCancel={event => { event.preventDefault(); onClose(); }}>
    <header className="fiscal-result-head">
      <FiscalIcon icon={icon} />
      <div><h2 id="fiscal-indicator-title">{label}</h2><p>Últimos {dias} dias · Produção</p></div>
      <button className="fiscal-result-close" type="button" autoFocus aria-label="Fechar detalhes do indicador" onClick={onClose}><FiscalGlyph art="close" /></button>
    </header>
    <div className="fiscal-indicator-toolbar">
      <span>{lista && <><strong>{lista.total} {lista.total === 1 ? 'emissão' : 'emissões'}</strong>
        {grupo === 'valor' && <span className="fiscal-indicator-total">{dinheiro.format(lista.centavos / 100)}</span>}</>}</span>
      <button type="button" onClick={atualizar} disabled={carregando || !!acao}><FiscalGlyph art="refresh" /> Atualizar</button>
    </div>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {mensagem && <p className="fiscal-notice" role="status">{mensagem}</p>}
    {carregando ? <p className="fiscal-dashboard-loading" role="status">Consultando emissões…</p>
      : lista && <div>
        {lista.parcial && <p className="fiscal-notice">Consulta limitada às 3.000 operações mais recentes no período.</p>}
        {lista.operacoes.length === 0 ? <p className="fiscal-chart-empty">{vazio}</p>
          : <ul className="fiscal-indicator-list">{lista.operacoes.map(nota => {
            const podeBaixar = nota.estado === 'autorizada' && nota.notaId && modelos[nota.modelo];
            const agendamento = nota.reenvioAgendadoPara;
            const reservaId = nota.reservaId;
            const corrigivel = !reservaId && !!nota.referenciaVenda && !!modelos[nota.modelo] &&
              ['rejeitada', 'falhou'].includes(nota.estado);
            const podeConsultar = !agendamento && (nota.estado === 'incerto' ||
              (nota.notaId && ['pendente', 'falha_emissor', 'denegada'].includes(nota.estado)));
            return <li key={nota.id} className="fiscal-indicator-note">
              <div className="fiscal-indicator-note-head">
                <div><h3>{modelos[nota.modelo] || 'Nota fiscal'} · {nota.referenciaVenda || nota.notaId || nota.id}</h3>
                  {Number.isFinite(nota.atualizadoEm) && <small>Atualizada em {dataHora.format(nota.atualizadoEm)}</small>}</div>
                <div><strong>{dinheiro.format(nota.centavos / 100)}</strong><span className="fiscal-indicator-status">{estados[nota.estado] || nota.estado}</span></div>
              </div>
              {agendamento && <p className="fiscal-indicator-schedule"><FiscalGlyph art="calendar" />
                <span><strong>Reenvio automático agendado</strong><small>{dataHora.format(agendamento)} · Na data e no horário da visita</small></span></p>}
              {nota.motivo && <p className="fiscal-indicator-reason">{nota.motivo}</p>}
              {corrigivel && !corrigirNota && <p className="fiscal-indicator-reason">Peça a um administrador fiscal para corrigir a nota com a mesma referência.</p>}
              {nota.estado === 'denegada' && <p className="fiscal-indicator-reason">Encaminhe o retorno ao responsável fiscal para tratar a denegação.</p>}
              <div className="fiscal-indicator-actions">
                {podeBaixar && (['pdf', 'xml'] as const).map(formato => <button key={formato} type="button" disabled={!!acao}
                  onClick={() => void acaoDaNota(nota, formato)}><FiscalGlyph art={formato} /> {formato.toUpperCase()}</button>)}
                {reservaId && <button type="button" className={grupo === 'revisar' ? 'fiscal-primary' : undefined}
                  onClick={() => abrirReserva(reservaId)}><FiscalGlyph art="reservations" /> Ver reserva</button>}
                {corrigivel && corrigirNota && <button type="button" className="fiscal-primary"
                  onClick={() => corrigirNota(nota)}><FiscalGlyph art="edit" /> Corrigir nota</button>}
                {podeConsultar && <button type="button" disabled={!!acao} onClick={() => void acaoDaNota(nota)}>
                  <FiscalGlyph art="refresh" /> {acao === nota.id ? 'Verificando…' : 'Verificar situação'}</button>}
              </div>
            </li>;
          })}</ul>}
        {lista.total > lista.limite && <nav className="fiscal-pagination" aria-label="Páginas do indicador">
          <button type="button" disabled={lista.pagina === 0 || !!acao} onClick={() => setPagina(lista.pagina - 1)}>Anterior</button>
          <span>Página {lista.pagina + 1} de {Math.ceil(lista.total / lista.limite)}</span>
          <button type="button" disabled={(lista.pagina + 1) * lista.limite >= lista.total || !!acao} onClick={() => setPagina(lista.pagina + 1)}>Próxima</button>
        </nav>}
      </div>}
  </dialog>;
}
