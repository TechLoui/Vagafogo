import { useEffect, useState, type FormEvent } from 'react';
import { LuCalendarCheck, LuCreditCard, LuDownload, LuFileCode2, LuFileText, LuRefreshCw, LuSearch, LuSettings2 } from 'react-icons/lu';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import type { FiscalRequest } from './FiscalBalcao';
import { baixarDocumentoFiscal, verificarOperacaoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';

type ReservaFiscal = { id: string; pagoEm: number; estado: string; motivo?: string; nome: string; atividade: string;
  data: string; horario: string; centavos: number; forma: string; cancelada: boolean; documentos: OperacaoFiscal[];
  pendencia?: 'composicao' | 'competencia' | 'vinculo' | 'endereco'; parcelas?: { brunch: number; trilha: number }; agendadaPara?: number };
const situacoes: Record<string, string> = {
  aguardando: 'Em conferência', programada: 'Agendada', pendencia: 'Revisão necessária', pronta: 'Na fila', pronto: 'Na fila',
  enviando: 'Enviando', pendente: 'Aguardando autorização', autorizada: 'Autorizada', falhou: 'Falha no envio', rejeitada: 'Rejeitada',
  denegada: 'Denegada', incerto: 'Envio a confirmar', cancelada: 'Cancelada', falha_emissor: 'Falha no emissor',
};
const formas: Record<string, string> = { PIX: 'Pix', CREDIT_CARD: 'Crédito', DEBIT_CARD: 'Débito', BOLETO: 'Boleto' };
const modelos = { nfse: 'NFS-e · Trilha', nfce: 'NFC-e · Brunch', nfe: 'NF-e · Brunch' };
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const dataHora = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
const dia = (data: string) => /^\d{4}-\d{2}-\d{2}$/.test(data) ? data.split('-').reverse().join('/') : data;
const status = (valor: string) => <span className={`fiscal-badge fiscal-badge--${valor === 'autorizada' ? 'emitida' : valor === 'pendencia' ? 'rejeitada' : valor}`}>{situacoes[valor] || valor}</span>;
const camposEndereco = [['logradouro', 'Rua ou avenida'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cep', 'CEP'], ['municipio', 'Município'], ['codigo_municipio', 'Código IBGE']] as const;

function RevisarReserva({ request, reserva, onDone }: { request: FiscalRequest; reserva: ReservaFiscal; onDone: () => void }) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [competencia, setCompetencia] = useState('');
  const [instituicao, setInstituicao] = useState('');
  const [autorizacao, setAutorizacao] = useState('');
  const [endereco, setEndereco] = useState<Record<string, string>>({});
  const pendencia = reserva.pendencia;
  async function salvar(event: FormEvent) {
    event.preventDefault();
    if (salvando) return;
    setErro('');
    setSalvando(true);
    try {
      await request(`emissao/reservas/${reserva.id}/revisar`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(pendencia === 'vinculo' && (instituicao || autorizacao) ? { instituicao, autorizacao } : {}),
          ...(pendencia === 'competencia' && competencia ? { competencia } : {}),
          ...(pendencia === 'endereco' && Object.values(endereco).some(Boolean) ? { endereco: { ...endereco, uf: 'GO' } } : {}) }) });
      onDone();
    } catch (error) { setErro(error instanceof Error ? error.message : 'Não foi possível encaminhar a revisão.'); }
    finally { setSalvando(false); }
  }
  return <details className="fiscal-reserva-review">
    <summary><LuSettings2 aria-hidden="true" /> Revisar emissão</summary>
    <form onSubmit={salvar}>
      <p className="fiscal-help">O painel reaproveita os dados da reserva e do pagamento. Após resolver o aviso acima, selecione Reavaliar emissão.</p>
      {pendencia === 'competencia' && <fieldset className="fiscal-line">
        <legend>Competência da NFS-e</legend>
        <div className="fiscal-form-grid"><label>Competência confirmada pela contabilidade<input type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} /></label></div>
      </fieldset>}
      {pendencia === 'vinculo' && <fieldset className="fiscal-line">
        <legend>Dados do comprovante</legend>
        <div className="fiscal-form-grid"><label>CNPJ da instituição<input inputMode="numeric" maxLength={18} value={instituicao} onChange={e => setInstituicao(e.target.value)} /></label>
          <label>Autorização da transação<input maxLength={32} value={autorizacao} onChange={e => setAutorizacao(e.target.value)} /></label></div>
      </fieldset>}
      {pendencia === 'endereco' && <fieldset className="fiscal-line">
        <legend>Endereço fiscal em Goiás</legend>
        <div className="fiscal-form-grid">{camposEndereco.map(([key, label]) => <label key={key}>{label}<input maxLength={key === 'codigo_municipio' ? 7 : key === 'cep' ? 9 : 60}
          inputMode={key === 'codigo_municipio' || key === 'cep' ? 'numeric' : undefined} value={endereco[key] || ''} onChange={e => setEndereco(current => ({ ...current, [key]: e.target.value }))} /></label>)}</div>
      </fieldset>}
      {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
      <button className="fiscal-primary" type="submit" disabled={salvando}><LuRefreshCw aria-hidden="true" /> {salvando ? 'Encaminhando…' : 'Reavaliar emissão'}</button>
    </form>
  </details>;
}

export function FiscalReservas({ request, podeRevisar, refresh }: { request: FiscalRequest; podeRevisar: boolean; refresh: number }) {
  const [reservas, setReservas] = useState<ReservaFiscal[]>([]);
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState('');
  const [offset, setOffset] = useState(0);
  const [proximo, setProximo] = useState<number | null>(null);
  const [versao, setVersao] = useState(0);
  const [consultando, setConsultando] = useState(true);
  const [erro, setErro] = useState('');
  const [acao, setAcao] = useState('');
  const recarregar = () => setVersao(value => value + 1);
  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams(filtro ? { id: filtro } : { offset: String(offset) });
    async function consultar() {
      setConsultando(true); setErro('');
      try {
        const result = await (await request(`emissao/reservas?${query}`, { signal: controller.signal })).json();
        if (!controller.signal.aborted) { setReservas(result.reservas || []); setProximo(result.proximo ?? null); }
      } catch (error) { if (!controller.signal.aborted) setErro(error instanceof Error ? error.message : 'Consulta indisponível.'); }
      finally { if (!controller.signal.aborted) setConsultando(false); }
    }
    void consultar();
    return () => controller.abort();
  }, [request, filtro, offset, refresh, versao]);
  function buscar(event: FormEvent) { event.preventDefault(); setFiltro(busca.trim()); setOffset(0); }
  async function documento(nota: OperacaoFiscal, formato?: FormatoFiscal) {
    if (acao) return;
    setAcao(nota.id); setErro('');
    try {
      if (formato && nota.notaId) await baixarDocumentoFiscal(request, nota.modelo, nota.notaId, formato);
      else {
        const atual = await verificarOperacaoFiscal(request, nota.id);
        setReservas(lista => lista.map(reserva => ({ ...reserva, documentos: reserva.documentos.map(item => item.id === atual.id ? atual : item) })));
      }
    } catch (error) { setErro(error instanceof Error ? error.message : 'Operação indisponível.'); }
    finally { setAcao(''); }
  }
  return <section className="fiscal-box fiscal-reservas" aria-labelledby="fiscal-reservas-title">
    <FiscalHeading icon={LuCalendarCheck} id="fiscal-reservas-title" title="Notas das reservas"
      detail="As reservas pagas e ativas geram notas no horário da visita. Acompanhe os documentos e eventuais pendências."
      actions={<button type="button" disabled={consultando} onClick={recarregar}><LuRefreshCw aria-hidden="true" /> Atualizar</button>} />
    <form className="fiscal-filters fiscal-reserva-filtros" onSubmit={buscar}>
      <label><span><LuSearch aria-hidden="true" /> Código interno da reserva</span><input type="search" value={busca} maxLength={60} onChange={e => setBusca(e.target.value)} placeholder="Cole o código da reserva" /></label>
      <button type="submit" disabled={consultando}><LuSearch aria-hidden="true" /> Buscar</button>
      {filtro && <button type="button" onClick={() => { setBusca(''); setFiltro(''); setOffset(0); }}>Limpar busca</button>}
    </form>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {consultando ? <p role="status">Consultando reservas…</p> : reservas.length ? <div className="fiscal-reserva-lista">
      {reservas.map(reserva => <article key={reserva.id} className="fiscal-reserva-card">
        <header>
          <div className="fiscal-row-title"><FiscalIcon icon={LuCalendarCheck} /><div><h3>{reserva.atividade || 'Reserva'}</h3>
            <p>{reserva.nome || 'Titular indisponível'}{reserva.data ? ` · ${dia(reserva.data)}` : ''}{reserva.horario ? ` às ${reserva.horario}` : ''}</p>
            <small className="fiscal-reserva-codigo">{reserva.id}</small></div></div>
          <div className="fiscal-reserva-pago"><strong>{money.format(reserva.centavos / 100)}</strong>
            <small><LuCreditCard aria-hidden="true" /> {formas[reserva.forma] || 'Asaas'} · {dataHora.format(reserva.pagoEm)}</small></div>
        </header>
        {reserva.cancelada && <p className="fiscal-notice">A reserva mudou de situação. Confira os documentos já enviados.</p>}
        {!reserva.cancelada && reserva.estado === 'programada' && reserva.agendadaPara &&
          <p className="fiscal-notice">Emissão agendada para {dataHora.format(reserva.agendadaPara)}.</p>}
        {!reserva.documentos.length && !!reserva.parcelas?.brunch && !!reserva.parcelas.trilha &&
          <dl className="fiscal-reserva-parcelas" aria-label="Valores calculados para o combo">
            <div><dt>Brunch</dt><dd>{money.format(reserva.parcelas.brunch / 100)}</dd></div>
            <div><dt>Trilha</dt><dd>{money.format(reserva.parcelas.trilha / 100)}</dd></div>
          </dl>}
        {reserva.documentos.length ? <ul className="fiscal-reserva-notas">{reserva.documentos.map(nota => <li key={nota.id}>
          <div className="fiscal-row-title"><FiscalIcon icon={LuFileText} tone="blue" /><div><strong>{modelos[nota.modelo]}</strong>
            <small>{money.format(nota.centavos / 100)} · {nota.referenciaVenda}</small>{nota.motivo && <p>{nota.motivo}</p>}</div></div>
          <div className="fiscal-reserva-nota-acoes">{status(nota.estado)}
            {nota.notaId && ['autorizada', 'cancelada'].includes(nota.estado) && <div className="fiscal-docs">
              <button type="button" disabled={!!acao} onClick={() => void documento(nota, 'pdf')}><LuDownload aria-hidden="true" /> PDF</button>
              <button type="button" disabled={!!acao} onClick={() => void documento(nota, 'xml')}><LuFileCode2 aria-hidden="true" /> XML</button>
            </div>}
            {['pendente', 'incerto', 'falha_emissor'].includes(nota.estado) && <button type="button" disabled={!!acao} onClick={() => void documento(nota)}><LuRefreshCw aria-hidden="true" /> Verificar</button>}
          </div>
        </li>)}</ul> : <div className="fiscal-reserva-estado">{status(reserva.estado)}
          {reserva.motivo && (reserva.estado !== 'programada' || !reserva.agendadaPara) && <p>{reserva.motivo}</p>}</div>}
        {podeRevisar && reserva.estado === 'pendencia' && !reserva.cancelada && <RevisarReserva key={reserva.pendencia} request={request} reserva={reserva} onDone={recarregar} />}
      </article>)}
    </div> : !erro && <div className="fiscal-empty"><LuCalendarCheck aria-hidden="true" /><h3>{filtro ? 'Reserva fiscal não encontrada' : 'Nenhuma reserva nesta consulta'}</h3>
      <p>{filtro ? 'Confira o código interno e se o pagamento entrou após a ativação do acompanhamento.' : 'Os novos pagamentos de reservas pelo Asaas aparecem aqui conforme são processados.'}</p></div>}
    {!consultando && (offset > 0 || proximo !== null) && <div className="fiscal-pagination">
      <button type="button" disabled={!offset} onClick={() => setOffset(value => Math.max(0, value - 20))}>Anterior</button>
      <span>Página {offset / 20 + 1}</span><button type="button" disabled={proximo === null} onClick={() => proximo !== null && setOffset(proximo)}>Próxima</button>
    </div>}
  </section>;
}
