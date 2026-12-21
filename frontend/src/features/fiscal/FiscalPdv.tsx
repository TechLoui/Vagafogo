import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FiscalGlyph } from './FiscalGlyph';
import { FiscalHeading } from './FiscalHeading';
import { FiscalSteps } from './FiscalSteps';
import { FiscalApiError } from './fiscalApi';
import type { FiscalRequest } from './FiscalBalcao';
import { baixarDocumentoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';
import { erroPdv, jsonPdv, moedaPdv, useCatalogoPdv, type ProdutoPdv } from './FiscalPdvCatalogo';
import { CatalogoNoCaixa, ItensDaCompra, type LinhaPdv } from './FiscalPdvItens';
import { cashierArt } from './fiscalArtwork';
import './fiscalPdv.css';

type VendaPdv = { id: string; referenciaVenda: string; centavos: number; meio: 'pix' | 'dinheiro'; criadoEm: number;
  estado: 'criando_pix' | 'aguardando_pix' | 'pago' | 'encerrado'; motivo?: string; fiscalPendente: boolean;
  documentos: OperacaoFiscal[]; pix?: { imagem: string; codigo: string; expiraEm: string } };
const etapas = [
  { label: 'Itens', icon: 'basket', caption: 'Itens e quantidades' },
  { label: 'Pagamento', icon: 'payment', caption: 'Cliente e conferência' },
  { label: 'Notas', icon: 'documents', caption: 'Pagamento e documentos' },
] as const;
const estados = { criando_pix: 'Gerando Pix', aguardando_pix: 'Aguardando Pix', pago: 'Pagamento confirmado', encerrado: 'Venda encerrada' };
const estadosNota: Record<string, string> = { pronto: 'Na fila', enviando: 'Enviando', pendente: 'Aguardando autorização', autorizada: 'Autorizada',
  rejeitada: 'Rejeitada', falhou: 'Falha na emissão', incerto: 'Envio a confirmar', cancelada: 'Cancelada', denegada: 'Denegada', falha_emissor: 'Falha no emissor' };
const CHAVE = 'vagafogo-pdv-venda';
const CHAVE_ITENS = 'vagafogo-pdv-itens';
const enderecoInicial = { logradouro: '', numero: '', bairro: '', cep: '', municipio: 'Pirenópolis', codigo_municipio: '5217302', uf: 'GO' };
const enderecoCampos = [['logradouro', 'Rua ou avenida'], ['numero', 'Número'], ['bairro', 'Bairro'], ['cep', 'CEP'],
  ['municipio', 'Município'], ['codigo_municipio', 'Código IBGE']] as const;
const idAnterior = () => { try { return sessionStorage.getItem(CHAVE) ?? ''; } catch { return ''; } };
function lembrar(id: string) { try { if (id) sessionStorage.setItem(CHAVE, id); else sessionStorage.removeItem(CHAVE); } catch { /* armazenamento bloqueado */ } }
function obterCarrinho(produtos: ProdutoPdv[]) {
  try {
    const linhas: { codigo: string; quantidade: number }[] = JSON.parse(sessionStorage.getItem(CHAVE_ITENS) ?? '[]');
    return linhas.slice(0, 30).flatMap(({ codigo, quantidade }) => {
      const item = produtos.find(p => p.codigo === codigo && p.ativo && p.centavos > 0);
      return item && Number.isInteger(quantidade) && quantidade >= 1 && quantidade <= 9999 ? [{ item, quantidade }] : [];
    });
  } catch { return []; }
}

export function FiscalPdv({ request, editarCatalogo, acompanhar }: { request: FiscalRequest; editarCatalogo: () => void; acompanhar: (referencia: string) => void }) {
  const [revisaoCatalogo, setRevisaoCatalogo] = useState(0);
  const catalogo = useCatalogoPdv(request, revisaoCatalogo);
  const [aba, setAba] = useState<'venda' | 'recentes'>('venda');
  const [visaoMovel, setVisaoMovel] = useState<'itens' | 'catalogo'>('catalogo');
  const [resumoAberto, setResumoAberto] = useState(false);
  const [partePagamento, setPartePagamento] = useState<'cliente' | 'endereco'>('cliente');
  const [carrinho, setCarrinho] = useState<LinhaPdv[]>([]);
  const [catalogoLido, setCatalogoLido] = useState(false);
  const [etapa, setEtapa] = useState(() => idAnterior() ? 2 : 0);
  const [meio, setMeio] = useState<'pix' | 'dinheiro'>('pix');
  const [identificar, setIdentificar] = useState(false);
  const [nome, setNome] = useState('');
  const [documento, setDocumento] = useState('');
  const [endereco, setEndereco] = useState(enderecoInicial);
  const [contribuinte, setContribuinte] = useState(false);
  const [inscricao, setInscricao] = useState('');
  const [id, setId] = useState(idAnterior);
  const [venda, setVenda] = useState<VendaPdv>();
  const [recentes, setRecentes] = useState<VendaPdv[]>();
  const [erro, setErro] = useState('');
  const [status, setStatus] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [checagem, setChecagem] = useState(0);
  const [erroConsulta, setErroConsulta] = useState('');
  const envio = useRef<Record<string, unknown> | undefined>(undefined);
  const enviando = useRef(false);
  const armarConsulta = useRef(!!id);
  const pix = useRef<VendaPdv['pix']>(undefined);
  const montado = useRef(false);
  const titulo = useRef<HTMLHeadingElement>(null);

  useEffect(() => { if (montado.current) titulo.current?.focus({ preventScroll: true }); montado.current = true; }, [etapa, aba, partePagamento]);
  useEffect(() => {
    if (catalogo.carregando || catalogo.erro) return;
    setCarrinho(obterCarrinho(catalogo.produtos)); setCatalogoLido(true);
  }, [catalogo.carregando, catalogo.erro, catalogo.produtos]);
  useEffect(() => {
    if (!catalogoLido || catalogo.carregando || catalogo.erro) return;
    try { sessionStorage.setItem(CHAVE_ITENS, JSON.stringify(carrinho.map(({ item, quantidade }) => ({ codigo: item.codigo, quantidade })))); }
    catch { /* armazenamento bloqueado */ }
  }, [carrinho, catalogoLido, catalogo.carregando, catalogo.erro]);
  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function consultar() {
      try {
        const atual: VendaPdv = await (await request(`pdv/vendas/${id}${pix.current ? '' : '?qr=1'}`, { signal: controller.signal })).json();
        if (controller.signal.aborted) return;
        if (atual.estado === 'aguardando_pix') pix.current = atual.pix ?? pix.current;
        else pix.current = undefined;
        setVenda({ ...atual, pix: pix.current }); setErroConsulta('');
        if (atual.estado === 'encerrado' || (atual.estado === 'pago' && !atual.fiscalPendente
          && !atual.documentos.some(nota => ['pronto', 'enviando', 'pendente'].includes(nota.estado)))) return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setErroConsulta(error instanceof FiscalApiError && error.status === 404
          ? 'A venda ainda não apareceu. Consulte novamente antes de iniciar outra cobrança.' : erroPdv(error));
      }
      timer = setTimeout(() => void consultar(), 4500);
    }
    if (armarConsulta.current) void consultar();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id, request, checagem]);

  const totais = carrinho.reduce((total, linha) => {
    total[linha.item.perfil === 'trilha' ? 'servico' : 'produto'] += linha.item.centavos * linha.quantidade;
    return total;
  }, { servico: 0, produto: 0 });
  const total = totais.produto + totais.servico;
  const qtd = carrinho.reduce((soma, linha) => soma + linha.quantidade, 0);
  const empresa = documento.replace(/\D/g, '').length === 14;
  const exigeEndereco = totais.produto > 0 && (empresa || totais.produto >= 1_000_000);
  const mostrarEndereco = exigeEndereco && partePagamento === 'endereco';
  const dadosObrigatorios = identificar || exigeEndereco || meio === 'pix';

  function mudarQuantidade(item: ProdutoPdv, delta: number) {
    setErro('');
    setCarrinho(atual => {
      const linha = atual.find(l => l.item.codigo === item.codigo);
      if (!linha) return atual.length >= 30 || delta < 1 ? atual : [...atual, { item, quantidade: 1 }];
      if (linha.quantidade + delta === 0) return atual.filter(l => l !== linha);
      return atual.map(l => l === linha ? { ...l, quantidade: Math.min(9999, linha.quantidade + delta) } : l);
    });
  }

  async function enviar(body: Record<string, unknown>) {
    if (enviando.current) return;
    enviando.current = true; setOcupado(true); setErro('');
    const referencia = String(body.id);
    try {
      await request('pdv/vendas', { ...jsonPdv('POST', body), signal: AbortSignal.timeout(30_000) });
      abrirVenda(referencia);
      envio.current = undefined;
    } catch (error) {
      if (error instanceof FiscalApiError && error.status < 500 && !id) {
        envio.current = undefined;
        setErro(erroPdv(error));
      } else {
        abrirVenda(referencia);
        setErro('O envio ficou sem resposta. Consulte a mesma venda ou tente confirmar a mesma referência.');
      }
    } finally { enviando.current = false; setOcupado(false); }
  }

  function confirmar(event: FormEvent) {
    event.preventDefault();
    if (!carrinho.length || ocupado) return;
    if (exigeEndereco && !mostrarEndereco) { setErro(''); setPartePagamento('endereco'); return; }
    const body = { id: crypto.randomUUID(), meio, confirmado: true, identificar: identificar || exigeEndereco || empresa,
      ...(dadosObrigatorios ? { cliente: { nome, documento } } : {}), ...(exigeEndereco ? { endereco } : {}),
      ...(empresa && contribuinte ? { ie: inscricao, ieTipo: '1' } : {}),
      itens: carrinho.map(({ item, quantidade }) => ({ codigo: item.codigo, quantidade, versao: item.versao, centavos: item.centavos, perfil: item.perfil })) };
    envio.current = body;
    void enviar(body);
  }

  function abrirVenda(vendaId: string) {
    armarConsulta.current = true; pix.current = undefined;
    lembrar(vendaId); setId(vendaId); setVenda(undefined); setErroConsulta(''); setAba('venda'); setEtapa(2); setChecagem(n => n + 1);
  }

  function reiniciar() {
    lembrar(''); pix.current = undefined; envio.current = undefined; setId(''); setVenda(undefined); setEtapa(0);
    setNome(''); setDocumento(''); setContribuinte(false); setInscricao(''); setEndereco(enderecoInicial); setIdentificar(false);
    setCarrinho([]); setErro(''); setErroConsulta(''); setStatus(''); setMeio('pix');
    setVisaoMovel('catalogo'); setResumoAberto(false); setPartePagamento('cliente');
  }

  async function abrirRecentes() {
    setAba('recentes'); setRecentes(undefined); setErro('');
    try { setRecentes((await (await request('pdv/vendas')).json()).vendas); }
    catch (error) { setErro(erroPdv(error)); setRecentes([]); }
  }

  const resumoFiscal = <dl className="fiscal-caixa-totais pdv-totais">
    {totais.produto > 0 && <div><dt>{empresa ? 'NF-e' : 'NFC-e'} · Produtos e brunch</dt><dd>{moedaPdv(totais.produto)}</dd></div>}
    {totais.servico > 0 && <div><dt>NFS-e · Serviços</dt><dd>{moedaPdv(totais.servico)}</dd></div>}
  </dl>;
  return <section className="fiscal-box pdv-caixa" aria-labelledby="pdv-caixa-titulo">
    <header className="pdv-barra">
      <div className="pdv-barra-titulo"><img className="fiscal-glyph" src={cashierArt} alt="" width="35" height="35" /><h1 id="pdv-caixa-titulo">Caixa</h1></div>
      <nav className="pdv-subabas" aria-label="Atalhos do caixa">
        <button type="button" disabled={ocupado} aria-pressed={aba === 'venda'} onClick={() => { setAba('venda'); setErro(''); }}><FiscalGlyph art="basket" /> Venda atual</button>
        <button type="button" disabled={ocupado} aria-pressed={aba === 'recentes'} onClick={() => void abrirRecentes()}><FiscalGlyph art="history" /> Vendas recentes</button>
        <button type="button" disabled={ocupado} onClick={editarCatalogo}><FiscalGlyph art="settings" /> Gerenciar produtos</button>
      </nav>
    </header>
    {aba === 'venda' && <FiscalSteps steps={etapas} current={etapa} label="Etapas da venda de balcão" />}
    <h2 className="pdv-etapa-acessivel" ref={titulo} tabIndex={-1}>{aba === 'recentes' ? 'Vendas recentes' : ['Itens da compra', mostrarEndereco ? 'Endereço fiscal' : 'Pagamento e dados fiscais', 'Retorno da venda'][etapa]}</h2>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {aba === 'recentes' && <section className="pdv-recentes" aria-labelledby="pdv-recentes-titulo">
      <h3 id="pdv-recentes-titulo">Vendas recentes</h3>
      {!recentes ? <p role="status">Consultando as vendas…</p> : !recentes.length ? <p>Nenhuma venda de balcão encontrada.</p>
        : <ul>{recentes.map(item => <li key={item.id}><button type="button" onClick={() => abrirVenda(item.id)}>
          <span>{new Date(item.criadoEm).toLocaleString('pt-BR')} · {estados[item.estado]}</span><strong>{moedaPdv(item.centavos)}</strong>
        </button></li>)}</ul>}
    </section>}

    {aba === 'venda' && etapa === 0 && <div className="pdv-area pdv-area-compra">
      <nav className="pdv-vistas-mobile" aria-label="Visualização da compra">
        <button type="button" aria-pressed={visaoMovel === 'catalogo'} onClick={() => setVisaoMovel('catalogo')}><FiscalGlyph art="catalog" /> Catálogo</button>
        <button type="button" aria-pressed={visaoMovel === 'itens'} onClick={() => setVisaoMovel('itens')}><FiscalGlyph art="basket" /> Itens da compra <small>{qtd}</small></button>
      </nav>
      <div className="pdv-posto" data-mobile={visaoMovel}>
        <ItensDaCompra carrinho={carrinho} editar={mudarQuantidade} />
        <CatalogoNoCaixa produtos={catalogo.produtos} carrinho={carrinho} carregando={catalogo.carregando} erro={catalogo.erro}
          atualizar={() => setRevisaoCatalogo(n => n + 1)} editar={mudarQuantidade} request={request} />
      </div>
      <footer className="pdv-rodape">
        <div className="pdv-rodape-total"><span>Total da compra</span><strong aria-live="polite">{moedaPdv(total)}</strong></div>
        <button type="button" className="fiscal-primary" disabled={!total} onClick={() => { setErro(''); setPartePagamento('cliente'); setEtapa(1); }}>Revisar e pagar <FiscalGlyph art="forward" /></button>
      </footer>
    </div>}

    {aba === 'venda' && etapa === 1 && <form onSubmit={confirmar} className="pdv-revisao pdv-area">
      <div className="pdv-revisao-grade"><div className="pdv-dados-pagamento">
      <h3>{mostrarEndereco ? 'Endereço fiscal' : 'Pagamento e dados fiscais'}</h3>
      {!mostrarEndereco && <>
      <fieldset className="pdv-escolhas"><legend>Forma de pagamento</legend>
        <label><input type="radio" name="pdv-meio" checked={meio === 'pix'} onChange={() => setMeio('pix')} /><FiscalGlyph art="payment" /> Pix pelo Asaas</label>
        <label><input type="radio" name="pdv-meio" checked={meio === 'dinheiro'} onChange={() => setMeio('dinheiro')} /><FiscalGlyph art="credits" /> Dinheiro</label>
      </fieldset>
      <label className="pdv-check"><input type="checkbox" checked={identificar || exigeEndereco || empresa} disabled={exigeEndereco || empresa}
        onChange={e => setIdentificar(e.target.checked)} /> Identificar o cliente no documento fiscal</label>
      {dadosObrigatorios && <fieldset className="pdv-campos"><legend>Dados do cliente</legend>
        {meio === 'pix' && <p>Nome e CPF ou CNPJ são usados para gerar a cobrança no Asaas.</p>}
        <label>Nome completo ou razão social<input required value={nome} maxLength={120} onChange={e => setNome(e.target.value)} /></label>
        <label>CPF ou CNPJ<input required inputMode="numeric" maxLength={18} value={documento} onChange={e => setDocumento(e.target.value)} /></label>
        {empresa && totais.produto > 0 && <label className="pdv-check"><input type="checkbox" checked={contribuinte} onChange={e => setContribuinte(e.target.checked)} /> Contribuinte do ICMS</label>}
        {empresa && contribuinte && totais.produto > 0 && <label>Inscrição estadual<input required inputMode="numeric" value={inscricao} onChange={e => setInscricao(e.target.value)} /></label>}
      </fieldset>}
      </>}
      {mostrarEndereco && <fieldset className="pdv-campos"><legend>Endereço em Goiás</legend>{enderecoCampos.map(([campo, label]) => <label key={campo}>{label}
        <input required value={endereco[campo]} onChange={e => setEndereco({ ...endereco, [campo]: e.target.value })} /></label>)}</fieldset>}
      {meio === 'dinheiro' && <p className="fiscal-notice">Confirme quando o dinheiro for recebido. As notas desta venda entram na fila de emissão.</p>}
      </div><aside className="pdv-bandeja pdv-resumo" aria-labelledby="pdv-resumo-titulo" data-aberto={resumoAberto}>
        <h4 id="pdv-resumo-titulo"><FiscalGlyph art="review" /> Resumo da venda</h4>
        <button type="button" className="pdv-resumo-toggle" aria-expanded={resumoAberto} aria-controls="pdv-resumo-detalhes"
          onClick={() => setResumoAberto(aberto => !aberto)}><FiscalGlyph art="review" /> Resumo da venda <FiscalGlyph art="expand" /></button>
        <div id="pdv-resumo-detalhes">
          <ul>{carrinho.map(({ item, quantidade }) => <li key={item.codigo}><span>{quantidade} × {item.descricao}</span><strong>{moedaPdv(item.centavos * quantidade)}</strong></li>)}</ul>
          {resumoFiscal}
        </div>
      </aside></div>
      <footer className="pdv-rodape"><button type="button" disabled={ocupado} onClick={() => { setErro(''); if (mostrarEndereco) setPartePagamento('cliente'); else setEtapa(0); }}>
        <FiscalGlyph art="back" /> {mostrarEndereco ? 'Voltar aos dados' : 'Voltar ao carrinho'}</button>
        <div className="pdv-rodape-total"><span>Total da compra</span><strong>{moedaPdv(total)}</strong></div>
        <div className="pdv-rodape-acao">
        <button type="submit" className="fiscal-primary" disabled={ocupado}>{ocupado ? 'Registrando a venda…'
          : exigeEndereco && !mostrarEndereco ? 'Continuar para endereço' : meio === 'pix' ? 'Gerar QR Code Pix' : 'Confirmar recebimento e emitir'}</button></div>
      </footer>
    </form>}

    {aba === 'venda' && etapa === 2 && <div className="pdv-retorno pdv-area">
      <div className="pdv-retorno-corpo">
      {erroConsulta && <p className="fiscal-alert" role="alert">{erroConsulta}</p>}
      {!venda && !erroConsulta && <p role="status">Consultando a venda…</p>}
      {venda && <article className="pdv-resultado" data-estado={venda.estado}>
        <FiscalHeading icon={venda.estado === 'pago' ? 'approved' : venda.estado === 'encerrado' ? 'alert' : 'payment'} title={estados[venda.estado]}
        detail={`${moedaPdv(venda.centavos)} · ${venda.meio === 'pix' ? 'Pix' : 'Dinheiro'}`} />
        {venda.motivo && <p className="fiscal-notice" role="status">{venda.motivo}</p>}
        {venda.estado === 'criando_pix' && <p role="status">Preparando a cobrança no Asaas. Esta página atualiza automaticamente.</p>}
        {venda.estado === 'aguardando_pix' && (!venda.pix ? <p role="status">Aguardando o QR Code do Asaas…</p> : <div className="pdv-qr">
          <img src={`data:image/png;base64,${venda.pix.imagem}`} alt="QR Code Pix para esta compra" width="240" height="240" />
          <div><p>Mostre o QR Code para o cliente escanear no aplicativo do banco.</p><label>Pix copia e cola<input readOnly value={venda.pix.codigo} onFocus={e => e.target.select()} /></label>
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(venda.pix!.codigo); setStatus('Código Pix copiado.'); }
              catch { setStatus('Selecione o código Pix para copiá-lo.'); } }}>Copiar código Pix</button></div>
        </div>)}
        {venda.documentos.length > 0 && <ul className="fiscal-reserva-notas">{venda.documentos.map(nota => <li key={nota.id}>
          <div><strong>{nota.modelo === 'nfse' ? 'NFS-e · Serviços' : `${nota.modelo === 'nfe' ? 'NF-e' : 'NFC-e'} · Produtos e brunch`} · {moedaPdv(nota.centavos)}</strong>
            <p>{estadosNota[nota.estado] || nota.estado}{nota.motivo ? ` · ${nota.motivo}` : ''}</p></div>
          {nota.estado === 'autorizada' && nota.notaId && <div className="fiscal-docs">{(['pdf','xml'] as FormatoFiscal[]).map(formato => <button key={formato} type="button"
            onClick={() => void baixarDocumentoFiscal(request, nota.modelo, nota.notaId!, formato).catch(error => setErro(erroPdv(error)))}>
            <FiscalGlyph art={formato} /> {formato.toUpperCase()}</button>)}</div>}
        </li>)}</ul>}
      </article>}
      {status && <p role="status">{status}</p>}
      </div>
      <footer className="pdv-rodape pdv-rodape-retorno"><button type="button" onClick={() => { pix.current = undefined; setChecagem(n => n + 1); }}><FiscalGlyph art="refresh" /> Atualizar</button>
        {envio.current && !venda && <button type="button" disabled={ocupado} onClick={() => envio.current && void enviar(envio.current)}>Confirmar mesma venda</button>}
        {venda && venda.documentos.length > 0 && <button type="button" onClick={() => acompanhar(venda.referenciaVenda)}>Ver em Acompanhamento</button>}
        {venda && <button className="fiscal-primary" type="button" onClick={reiniciar}>{venda.estado === 'aguardando_pix' || venda.estado === 'criando_pix' ? 'Deixar pendente e abrir nova venda' : 'Nova venda'}</button>}
      </footer>
    </div>}
  </section>;
}
