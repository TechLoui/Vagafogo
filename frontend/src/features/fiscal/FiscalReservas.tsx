import { FiscalGlyph } from './FiscalGlyph';
import { useEffect, useState, type FormEvent } from 'react';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import type { FiscalRequest } from './FiscalBalcao';
import { baixarDocumentoFiscal, verificarOperacaoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';

type ReservaFiscal = { id: string; pagoEm: number; estado: string; motivo?: string; nome: string; atividade: string;
  data: string; horario: string; centavos: number | null; forma: string; cancelada: boolean; documentos: OperacaoFiscal[];
  origemIndisponivel?: boolean;
  pendencia?: 'composicao' | 'competencia' | 'vinculo' | 'endereco' | 'pagamento'; parcelas?: { brunch: number; trilha: number };
  agendadaPara?: number; brunchPendente?: boolean; referenciaAsaas?: string; instituicaoAsaas?: string };
const situacoes: Record<string, string> = {
  aguardando: 'Em conferência', programada: 'Agendada', pendencia: 'Revisão necessária', pronta: 'Na fila', pronto: 'Na fila',
  enviando: 'Enviando', pendente: 'Aguardando autorização', autorizada: 'Autorizada', falhou: 'Falha no envio', rejeitada: 'Rejeitada',
  denegada: 'Denegada', incerto: 'Envio a confirmar', cancelada: 'Cancelada', falha_emissor: 'Falha no emissor',
  origem_indisponivel: 'Cadastro indisponível',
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
  const cnpjPadrao = reserva.instituicaoAsaas?.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') ?? '';
  const cartao = reserva.forma === 'CREDIT_CARD' || reserva.forma === 'DEBIT_CARD';
  const referencia = reserva.referenciaAsaas ?? '';
  const codigoPadrao = cartao && referencia.length <= 32 ? referencia : '';
  const [instituicao, setInstituicao] = useState(cnpjPadrao);
  const [autorizacao, setAutorizacao] = useState(codigoPadrao);
  const [endereco, setEndereco] = useState<Record<string, string>>({});
  const pendencia = reserva.pendencia;
  async function reavaliar(dados: Record<string, unknown>) {
    if (salvando) return;
    setErro('');
    setSalvando(true);
    try {
      await request(`emissao/reservas/${reserva.id}/revisar`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dados) });
      onDone();
    } catch (error) { setErro(error instanceof Error ? error.message : 'Não foi possível encaminhar a revisão.'); }
    finally { setSalvando(false); }
  }
  function salvar(event: FormEvent) {
    event.preventDefault();
    const mesmosDados = instituicao === cnpjPadrao && autorizacao === codigoPadrao;
    void reavaliar({
      ...(pendencia === 'vinculo' && !mesmosDados ? { instituicao, autorizacao } : {}),
      ...(pendencia === 'competencia' && competencia ? { competencia } : {}),
      ...(pendencia === 'endereco' && Object.values(endereco).some(Boolean) ? { endereco: { ...endereco, uf: 'GO' } } : {}),
    });
  }
  return <details className="fiscal-reserva-review">
    <summary><FiscalGlyph art="settings" /> Revisar emissão</summary>
    <form onSubmit={salvar}>
      {pendencia === 'pagamento' ? <p className="fiscal-help">Confira a cobrança indicada e o total no cadastro da reserva. Se o total foi alterado, verifique como o complemento foi recebido. Após a conferência, selecione Reavaliar pagamento.</p>
        : pendencia !== 'vinculo' && <p className="fiscal-help">O painel reaproveita os dados da reserva e do pagamento. Após resolver o aviso acima, selecione Reavaliar emissão.</p>}
      {pendencia === 'competencia' && <fieldset className="fiscal-line">
        <legend>Competência da NFS-e</legend>
        <div className="fiscal-form-grid"><label>Competência confirmada pela contabilidade<input type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} /></label></div>
      </fieldset>}
      {pendencia === 'vinculo' && <fieldset className="fiscal-line">
        <legend>Vínculo fiscal do pagamento do brunch</legend>
        <p className="fiscal-help">{cartao ? 'O painel consulta a autorização do Asaas primeiro. Quando ela está indisponível, usa a referência da cobrança desta reserva.'
          : 'Para Pix, o painel consulta o identificador da transação no comprovante do Asaas.'}</p>
        <div className="fiscal-form-grid"><label>CNPJ da instituição<input required inputMode="numeric" maxLength={18} value={instituicao} onChange={e => setInstituicao(e.target.value)} /></label>
          <label>Código de autorização (cAut)<input required maxLength={32} value={autorizacao} onChange={e => setAutorizacao(e.target.value)} /></label></div>
      </fieldset>}
      {pendencia === 'endereco' && <fieldset className="fiscal-line">
        <legend>Endereço fiscal em Goiás</legend>
        <div className="fiscal-form-grid">{camposEndereco.map(([key, label]) => <label key={key}>{label}<input maxLength={key === 'codigo_municipio' ? 7 : key === 'cep' ? 9 : 60}
          inputMode={key === 'codigo_municipio' || key === 'cep' ? 'numeric' : undefined} value={endereco[key] || ''} onChange={e => setEndereco(current => ({ ...current, [key]: e.target.value }))} /></label>)}</div>
      </fieldset>}
      {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
      <div className="fiscal-reserva-review-actions">
        <button className="fiscal-primary" type="submit" disabled={salvando || (pendencia === 'vinculo' && (!instituicao.trim() || !autorizacao.trim()))}>
          <FiscalGlyph art={pendencia === 'vinculo' ? 'edit' : 'refresh'} /> {salvando ? 'Encaminhando…' : pendencia === 'vinculo' ? 'Salvar vínculo e reavaliar' : pendencia === 'pagamento' ? 'Reavaliar pagamento' : 'Reavaliar emissão'}
        </button>
        {pendencia === 'vinculo' && <button type="button" onClick={() => void reavaliar({})} disabled={salvando}><FiscalGlyph art="refresh" /> Consultar Asaas</button>}
      </div>
    </form>
  </details>;
}

export function FiscalReservas({ request, podeRevisar, refresh, buscaInicial = '' }: { request: FiscalRequest; podeRevisar: boolean; refresh: number; buscaInicial?: string }) {
  const [reservas, setReservas] = useState<ReservaFiscal[]>([]);
  const [busca, setBusca] = useState(buscaInicial);
  const [filtro, setFiltro] = useState(buscaInicial);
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
    <FiscalHeading icon="reservations" id="fiscal-reservas-title" title="Notas das reservas"
      detail="As reservas pagas e ativas geram notas no horário da visita. Acompanhe os documentos e eventuais pendências."
      actions={<button type="button" disabled={consultando} onClick={recarregar}><FiscalGlyph art="refresh" /> Atualizar</button>} />
    <form className="fiscal-filters fiscal-reserva-filtros" onSubmit={buscar}>
      <label><span><FiscalGlyph art="search" /> Código interno da reserva</span><input type="search" value={busca} maxLength={60} onChange={e => setBusca(e.target.value)} placeholder="Cole o código da reserva" /></label>
      <button type="submit" disabled={consultando}><FiscalGlyph art="search" /> Buscar</button>
      {filtro && <button type="button" onClick={() => { setBusca(''); setFiltro(''); setOffset(0); }}>Limpar busca</button>}
    </form>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {consultando ? <p role="status">Consultando reservas…</p> : reservas.length ? <div className="fiscal-reserva-lista">
      {reservas.map(reserva => <article key={reserva.id} className="fiscal-reserva-card">
        <header>
          <div className="fiscal-row-title"><FiscalIcon icon="reservations" /><div><h3>{reserva.origemIndisponivel ? 'Reserva não encontrada no cadastro' : reserva.atividade || 'Reserva'}</h3>
            {!reserva.origemIndisponivel && <p>{reserva.nome || 'Titular indisponível'}{reserva.data ? ` · ${dia(reserva.data)}` : ''}{reserva.horario ? ` às ${reserva.horario}` : ''}</p>}
            <small className="fiscal-reserva-codigo">{reserva.id}</small></div></div>
          <div className="fiscal-reserva-pago"><strong>{reserva.centavos === null ? 'Valor indisponível' : money.format(reserva.centavos / 100)}</strong>
            <small><FiscalGlyph art="payment" /> {formas[reserva.forma] || 'Asaas'} · {dataHora.format(reserva.pagoEm)}</small></div>
        </header>
        {reserva.cancelada && <p className="fiscal-notice">{reserva.origemIndisponivel
          ? `O cadastro original desta reserva está ausente. Confira a exclusão e a cobrança vinculada no Asaas.${reserva.documentos.length ? ' Consulte os documentos fiscais vinculados abaixo.' : ''}`
          : 'A reserva mudou de situação. Confira os documentos já enviados.'}</p>}
        {!reserva.cancelada && reserva.estado === 'programada' && reserva.agendadaPara &&
          <p className="fiscal-notice">Emissão agendada para {dataHora.format(reserva.agendadaPara)}.</p>}
        {(!reserva.documentos.length || reserva.brunchPendente) && !!reserva.parcelas?.brunch && !!reserva.parcelas.trilha &&
          <dl className="fiscal-reserva-parcelas" aria-label="Valores calculados para o combo">
            <div><dt>Brunch</dt><dd>{money.format(reserva.parcelas.brunch / 100)}</dd></div>
            <div><dt>Trilha</dt><dd>{money.format(reserva.parcelas.trilha / 100)}</dd></div>
          </dl>}
        {!!reserva.documentos.length && <ul className="fiscal-reserva-notas">{reserva.documentos.map(nota => <li key={nota.id}>
          <div className="fiscal-row-title"><FiscalIcon icon="documents" tone="blue" /><div><strong>{modelos[nota.modelo]}</strong>
            <small>{money.format(nota.centavos / 100)} · {nota.referenciaVenda}</small>{nota.motivo && <p>{nota.motivo}</p>}</div></div>
          <div className="fiscal-reserva-nota-acoes">{status(nota.estado)}
            {nota.notaId && ['autorizada', 'cancelada'].includes(nota.estado) && <div className="fiscal-docs">
              <button type="button" disabled={!!acao} onClick={() => void documento(nota, 'pdf')}><FiscalGlyph art="pdf" /> PDF</button>
              <button type="button" disabled={!!acao} onClick={() => void documento(nota, 'xml')}><FiscalGlyph art="xml" /> XML</button>
            </div>}
            {['pendente', 'incerto', 'falha_emissor'].includes(nota.estado) && <button type="button" disabled={!!acao} onClick={() => void documento(nota)}><FiscalGlyph art="refresh" /> Verificar</button>}
          </div>
        </li>)}</ul>}
        {(!reserva.documentos.length || reserva.estado === 'pendencia' || reserva.brunchPendente) && <div className="fiscal-reserva-estado">
          {reserva.brunchPendente && <strong>Brunch</strong>}{status(reserva.estado)}
          {reserva.motivo && (reserva.estado !== 'programada' || !reserva.agendadaPara) && <p>{reserva.motivo}</p>}
          {reserva.referenciaAsaas && <p className="fiscal-reserva-codigo">Referência da cobrança no Asaas <code>{reserva.referenciaAsaas}</code></p>}
          {!reserva.cancelada && reserva.brunchPendente && reserva.estado === 'aguardando' && reserva.pendencia === 'vinculo' && <p>Nova consulta ao Asaas agendada.</p>}
        </div>}
        {podeRevisar && !reserva.cancelada && (reserva.estado === 'pendencia' ||
          (reserva.estado === 'aguardando' && reserva.brunchPendente && reserva.pendencia === 'vinculo')) &&
          <RevisarReserva key={reserva.pendencia} request={request} reserva={reserva} onDone={recarregar} />}
      </article>)}
    </div> : !erro && <div className="fiscal-empty"><FiscalGlyph art="reservations" /><h3>{filtro ? 'Reserva fiscal não encontrada' : 'Nenhuma reserva nesta consulta'}</h3>
      <p>{filtro ? 'Confira o código interno e se o pagamento entrou após a ativação do acompanhamento.' : 'Os novos pagamentos de reservas pelo Asaas aparecem aqui conforme são processados.'}</p></div>}
    {!consultando && (offset > 0 || proximo !== null) && <div className="fiscal-pagination">
      <button type="button" disabled={!offset} onClick={() => setOffset(value => Math.max(0, value - 20))}>Anterior</button>
      <span>Página {offset / 20 + 1}</span><button type="button" disabled={proximo === null} onClick={() => proximo !== null && setOffset(proximo)}>Próxima</button>
    </div>}
  </section>;
}
