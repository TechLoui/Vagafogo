import { FiscalGlyph } from './FiscalGlyph';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { centavos, type Catalogo, type FiscalRequest, type ModeloFiscal } from './FiscalBalcao';
import { FiscalApiError } from './fiscalApi';
import { FiscalCatalogo } from './FiscalCatalogo';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import { baixarDocumentoFiscal, verificarOperacaoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';
import { FiscalSteps } from './FiscalSteps';

type LinhaCaixa = { id: string; item: Catalogo; qtd: string; valor: string };
type Previa = { token: string; centavos: number; documentos: { modelo: ModeloFiscal; centavos: number }[] };
type Venda = { referenciaVenda: string; autorizacao: string; centavos: number; documentos: OperacaoFiscal[] };
type Homologacao = 'consultando' | 'pronta' | 'sem_csc' | 'indisponivel';

const entrada: Catalogo = { codigo: 'ENTRADA-PDV', descricao: 'Entrada da Trilha Vagafogo', perfil: 'trilha', centavos: 0, unidade: 'UN',
  ncm: '', cfop: '', pis: '', cofins: '', origem: '', csosn: '', cest: '' };
const meios = { cartao_credito: 'Cartão de crédito', cartao_debito: 'Cartão de débito', pix: 'Pix' } as const;
type Meio = keyof typeof meios;
const dinheiro = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const money = (valor: number) => dinheiro.format(valor / 100);
const nomes = { nfse: 'NFS-e · entradas e serviços', nfce: 'NFC-e · produtos', nfe: 'NF-e · produtos' };
const estados: Record<string, string> = { pronto: 'Na fila', enviando: 'Enviando', pendente: 'Aguardando autorização',
  autorizada: 'Autorizada', rejeitada: 'Rejeitada', falhou: 'Falha no envio', incerto: 'Envio a confirmar',
  cancelada: 'Cancelada', denegada: 'Denegada', falha_emissor: 'Falha no emissor' };
const etapas = [
  { label: 'Itens', icon: 'basket', caption: 'Produtos e entradas' },
  { label: 'Pagamento', icon: 'payment', caption: 'Revisão e simulação' },
  { label: 'Documentos', icon: 'documents', caption: 'Notas e arquivos da venda' },
] as const;
const resposta = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const mensagem = (error: unknown) => error instanceof Error ? error.message : 'A operação está temporariamente indisponível.';

export function FiscalCaixaMisto({ request, acompanhar }: { request: FiscalRequest; acompanhar: (busca: string) => void }) {
  const [linhas, setLinhas] = useState<LinhaCaixa[]>([]);
  const [catalogo, setCatalogo] = useState<Catalogo[]>([]);
  const [etapa, setEtapa] = useState(0);
  const [meio, setMeio] = useState<Meio>('cartao_credito');
  const [vendaId, setVendaId] = useState(() => crypto.randomUUID());
  const [previa, setPrevia] = useState<Previa>();
  const [venda, setVenda] = useState<Venda>();
  const [busy, setBusy] = useState(false);
  const [acaoNota, setAcaoNota] = useState('');
  const [erro, setErro] = useState('');
  const [erroCatalogo, setErroCatalogo] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [reconsulta, setReconsulta] = useState(0);
  const [envioIncerto, setEnvioIncerto] = useState(false);
  const [recusado, setRecusado] = useState(false);
  const [simulacaoLocal, setSimulacaoLocal] = useState(false);
  const [homologacao, setHomologacao] = useState<Homologacao>('consultando');
  const [revisaoEmitente, setRevisaoEmitente] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const etapaAnterior = useRef(etapa);
  const titulo = useId();

  useEffect(() => {
    if (etapa !== etapaAnterior.current) heading.current?.focus();
    etapaAnterior.current = etapa;
  }, [etapa]);

  useEffect(() => {
    const controller = new AbortController();
    request('emissao/catalogo', { signal: controller.signal }).then(r => r.json()).then(data => {
      if (!controller.signal.aborted) setCatalogo(Array.isArray(data.itens) ? data.itens : []);
    }).catch(error => { if (!controller.signal.aborted) setErroCatalogo(mensagem(error)); })
      .finally(() => { if (!controller.signal.aborted) setCarregando(false); });
    return () => controller.abort();
  }, [request]);

  useEffect(() => {
    if (etapa !== 1) return;
    const controller = new AbortController();
    setHomologacao('consultando');
    request('emissao/emitente', { signal: controller.signal }).then(r => r.json()).then(dados => {
      if (!controller.signal.aborted) setHomologacao(dados.cscHomologacao === true ? 'pronta' : dados.cscHomologacao === false ? 'sem_csc' : 'indisponivel');
    }).catch(() => { if (!controller.signal.aborted) setHomologacao('indisponivel'); });
    return () => controller.abort();
  }, [etapa, request, revisaoEmitente]);

  useEffect(() => {
    if (etapa !== 2 || simulacaoLocal) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const prazo = Date.now() + 60_000;
    async function consultar() {
      try {
        const atual: Venda = await (await request(`emissao/caixa-teste/${vendaId}`, { signal: controller.signal })).json();
        if (controller.signal.aborted) return;
        setVenda(atual);
        if (!atual.documentos.some(nota => ['pronto', 'enviando', 'pendente'].includes(nota.estado))) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof FiscalApiError && error.status < 500) { setErro(mensagem(error)); return; }
      }
      if (Date.now() < prazo) timer = setTimeout(() => void consultar(), 3000);
      else setErro('Ainda não foi possível concluir a consulta. Use Atualizar para verificar o retorno.');
    }
    void consultar();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [etapa, simulacaoLocal, request, vendaId, reconsulta]);

  const totais = linhas.reduce((total, linha) => {
    const grupo = linha.item.perfil === 'trilha' ? 'servico' : 'produto';
    total[grupo] += centavos(linha.valor) * (Number.isSafeInteger(Number(linha.qtd)) ? Number(linha.qtd) : 0);
    return total;
  }, { servico: 0, produto: 0 });

  function adicionar(item: Catalogo) {
    setLinhas(lista => [...lista, { id: crypto.randomUUID(), item, qtd: '1',
      valor: item.centavos > 0 ? (item.centavos / 100).toFixed(2).replace('.', ',') : '' }]);
    setErro('');
  }

  function editar(id: string, campo: 'qtd' | 'valor', value: string) {
    setLinhas(lista => lista.map(linha => linha.id === id ? { ...linha, [campo]: value } : linha));
  }

  async function revisar(event: FormEvent) {
    event.preventDefault();
    if (busy || envioIncerto) return;
    setErro('');
    setRecusado(false);
    if (!totais.servico || !totais.produto || linhas.some(linha => !centavos(linha.valor) || Number(linha.qtd) < 1)) {
      setErro('Adicione uma entrada e um produto com valores maiores que zero.');
      return;
    }
    setBusy(true);
    try {
      const r = await request('emissao/caixa-teste/previa', resposta({ vendaId, forma: meio,
        itens: linhas.map(linha => ({ codigo: linha.item.codigo, quantidade: Number(linha.qtd), centavos: centavos(linha.valor) })) }));
      setPrevia(await r.json());
      setEtapa(1);
    } catch (error) { setErro(mensagem(error)); }
    finally { setBusy(false); }
  }

  async function simular(resultado: 'aprovado' | 'recusado') {
    if (!previa || busy) return;
    setBusy(true); setErro(''); setRecusado(false);
    try {
      const r = await request('emissao/caixa-teste/confirmar', { ...resposta({ token: previa.token, resultado }), signal: AbortSignal.timeout(20_000) });
      const { aprovado } = await r.json();
      setEnvioIncerto(false);
      if (aprovado) setEtapa(2);
      else setRecusado(true);
    } catch (error) {
      if (!(error instanceof FiscalApiError) || error.status >= 500) {
        setEnvioIncerto(true);
        setErro('O retorno da venda está pendente. Repita a consulta com esta mesma referência.');
      } else setErro(mensagem(error));
    } finally { setBusy(false); }
  }

  function novaVenda() {
    setVendaId(crypto.randomUUID()); setEtapa(0); setLinhas([]); setPrevia(undefined); setVenda(undefined);
    setErro(''); setEnvioIncerto(false); setRecusado(false);
    setSimulacaoLocal(false);
  }

  async function acionarNota(nota: OperacaoFiscal, formato?: FormatoFiscal) {
    if (acaoNota) return;
    setAcaoNota(nota.id); setErro('');
    try {
      if (formato && nota.notaId) await baixarDocumentoFiscal(request, nota.modelo, nota.notaId, formato);
      else {
        await verificarOperacaoFiscal(request, nota.id);
        setReconsulta(value => value + 1);
      }
    } catch (error) { setErro(mensagem(error)); }
    finally { setAcaoNota(''); }
  }

  const resumoVenda = previa && <dl className="fiscal-caixa-totais">{previa.documentos.map(nota => <div key={nota.modelo}><dt>{nomes[nota.modelo]}</dt><dd>{money(nota.centavos)}</dd></div>)}
    <div><dt>Pagamento único · {meios[meio]}</dt><dd>{money(previa.centavos)}</dd></div>
  </dl>;
  const tituloEtapa = ['Itens da venda', 'Revisão do pagamento', simulacaoLocal ? 'Resultado da simulação' : 'Retorno dos documentos'][etapa];

  return <section className="fiscal-box fiscal-wizard fiscal-caixa-misto" aria-labelledby={titulo}>
    <div className="fiscal-section-title"><FiscalIcon icon={etapas[etapa].icon} /><div>
      <h2 id={titulo} ref={heading} tabIndex={-1}>{tituloEtapa}</h2>
      <p>Ambiente de testes · pagamento simulado</p>
    </div></div>
    <FiscalSteps steps={etapas} current={etapa} label="Etapas da venda mista" />
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}

    {etapa === 0 && <form onSubmit={revisar}>
      <fieldset className="fiscal-stage-block"><legend>Produtos e entradas</legend>
        {carregando && <p role="status">Carregando catálogo…</p>}
        {erroCatalogo && <p role="alert" className="fiscal-alert">{erroCatalogo}</p>}
        {catalogo.length > 0 && <FiscalCatalogo itens={catalogo} trilha={false} limite={linhas.length >= 30} onAdd={adicionar} />}
        {!carregando && !erroCatalogo && catalogo.length === 0 && <p className="fiscal-help">Importe o catálogo fiscal em Configuração fiscal para adicionar produtos.</p>}
        {!catalogo.some(item => item.perfil === 'trilha') && <button type="button" disabled={linhas.length >= 30} onClick={() => adicionar(entrada)}>Adicionar entrada da trilha</button>}
        {linhas.length > 0 && <ul className="fiscal-caixa-itens">{linhas.map((linha, index) => <li key={linha.id}>
          <div><strong>{linha.item.descricao}</strong><small>{linha.item.perfil === 'trilha' ? 'Serviço · NFS-e' : 'Produto · NFC-e'}</small></div>
          <label>Qtd.<input type="number" required min="1" max="9999" step="1" value={linha.qtd} onChange={event => editar(linha.id, 'qtd', event.target.value)} /></label>
          <label>Unitário (R$)<input inputMode="decimal" required value={linha.valor} onChange={event => editar(linha.id, 'valor', event.target.value)} /></label>
          <button type="button" aria-label={`Remover item ${index + 1}`} onClick={() => setLinhas(lista => lista.filter(item => item.id !== linha.id))}><FiscalGlyph art="trash" /></button>
        </li>)}</ul>}
      </fieldset>
      <fieldset className="fiscal-stage-block"><legend>Forma de pagamento de teste</legend><label>Pagamento<select value={meio} onChange={event => setMeio(event.target.value as Meio)}>
        {Object.entries(meios).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
      </select></label></fieldset>
      <dl className="fiscal-caixa-totais"><div><dt>Entradas · NFS-e</dt><dd>{money(totais.servico)}</dd></div>
        <div><dt>Produtos · NFC-e</dt><dd>{money(totais.produto)}</dd></div><div><dt>Total da venda</dt><dd>{money(totais.servico + totais.produto)}</dd></div></dl>
      <div className="fiscal-caixa-acoes"><button type="submit" className="fiscal-primary" disabled={busy || linhas.length < 2}>
        {busy ? 'Preparando…' : 'Revisar venda'} <FiscalGlyph art="forward" />
      </button></div>
    </form>}

    {etapa === 1 && previa && <>
      {resumoVenda}
      {recusado && <p className="fiscal-notice" role="status">Pagamento de teste recusado. A venda aguarda aprovação.</p>}
      <div className="fiscal-caixa-acoes">
        <button type="button" disabled={busy || envioIncerto} onClick={() => { setEtapa(0); setErro(''); }}><FiscalGlyph art="back" /> Voltar aos itens</button>
        <button type="button" disabled={busy || envioIncerto} onClick={() => void simular('recusado')}>Simular recusa</button>
        <button className="fiscal-primary" type="button" disabled={busy || envioIncerto} onClick={() => {
          setErro(''); setSimulacaoLocal(true); setEtapa(2);
        }}><FiscalGlyph art="payment" /> Simular aprovação
        </button>
      </div>
      <div className="fiscal-notice fiscal-caixa-homologacao">
        <div><strong>Teste com a SEFAZ em homologação</strong>
          <p role="status">{homologacao === 'consultando' ? 'Consultando o emitente…'
            : homologacao === 'sem_csc' ? 'O Notas Dev ainda precisa do CSC de homologação da NFC-e.'
            : homologacao === 'pronta' ? 'Envie as notas de teste para validar o retorno do emissor.'
            : 'Consulta ao emitente indisponível. A simulação no painel está disponível.'}</p></div>
        <div>
          {(homologacao === 'sem_csc' || homologacao === 'indisponivel') && !envioIncerto &&
            <button type="button" disabled={busy} onClick={() => setRevisaoEmitente(value => value + 1)}><FiscalGlyph art="refresh" /> Atualizar situação</button>}
          <button type="button" disabled={busy || (homologacao !== 'pronta' && !envioIncerto)} onClick={() => void simular('aprovado')}>
            <FiscalGlyph art="documents" /> {envioIncerto ? 'Confirmar retorno da venda' : 'Enviar à homologação'}
          </button>
        </div>
      </div>
    </>}

    {etapa === 2 && simulacaoLocal && <>
      <FiscalHeading icon="approved" title="Simulação concluída"
        detail="Pagamento aprovado no teste. Os valores abaixo são uma prévia fiscal, sem transmissão de notas." />
      {resumoVenda}
      <div className="fiscal-caixa-acoes">
        <button type="button" onClick={() => { setSimulacaoLocal(false); setEtapa(1); }}><FiscalGlyph art="back" /> Voltar à revisão</button>
        <button type="button" className="fiscal-primary" onClick={novaVenda}>Nova venda de teste</button>
      </div>
    </>}

    {etapa === 2 && !simulacaoLocal && <>
      <FiscalHeading icon="approved" title="Pagamento de teste aprovado" detail={venda ? `${money(venda.centavos)} · ${meios[meio]} · ${venda.autorizacao}` : 'Consultando os documentos desta venda.'}
        actions={<button type="button" disabled={!!acaoNota} onClick={() => { setErro(''); setReconsulta(value => value + 1); }}><FiscalGlyph art="refresh" /> Atualizar</button>} />
      {venda && <><p className="fiscal-help">{venda.referenciaVenda}</p><ul className="fiscal-reserva-notas">{venda.documentos.map(nota => <li key={nota.id}>
        <div><strong>{nomes[nota.modelo]} · {money(nota.centavos)}</strong>{nota.motivo && <p>{nota.motivo}</p>}</div>
        <div className="fiscal-reserva-nota-acoes"><span className={`fiscal-badge fiscal-badge--${nota.estado === 'autorizada' ? 'emitida' : nota.estado}`}>{estados[nota.estado] || nota.estado}</span>
          {nota.estado === 'autorizada' && nota.notaId && <div className="fiscal-docs">
            <button type="button" disabled={!!acaoNota} onClick={() => void acionarNota(nota, 'pdf')}><FiscalGlyph art="pdf" /> PDF</button>
            <button type="button" disabled={!!acaoNota} onClick={() => void acionarNota(nota, 'xml')}><FiscalGlyph art="xml" /> XML</button>
          </div>}
          {['pendente', 'incerto', 'falha_emissor'].includes(nota.estado) && <button type="button" disabled={!!acaoNota} onClick={() => void acionarNota(nota)}>Verificar</button>}
        </div>
      </li>)}</ul></>}
      <div className="fiscal-caixa-acoes">
        {venda && <button type="button" onClick={() => acompanhar(venda.referenciaVenda)}>Ver em Acompanhamento</button>}
        <button type="button" className="fiscal-primary" onClick={novaVenda}>Nova venda de teste</button>
      </div>
    </>}
  </section>;
}
