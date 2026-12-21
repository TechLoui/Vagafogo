import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { FiscalGlyph } from './FiscalGlyph';
import { FiscalHeading } from './FiscalHeading';
import { FiscalSteps } from './FiscalSteps';
import { FiscalApiError } from './fiscalApi';
import type { FiscalRequest } from './FiscalBalcao';
import { baixarDocumentoFiscal, type FormatoFiscal, type OperacaoFiscal } from './fiscalDocumentos';
import { erroPdv, FotoPdv, jsonPdv, moedaPdv, normalizarBusca, perfisPdv, useCatalogoPdv, type ProdutoPdv } from './FiscalPdvCatalogo';
import './fiscalPdv.css';

type Linha = { item: ProdutoPdv; quantidade: number };
type VendaPdv = { id: string; referenciaVenda: string; centavos: number; meio: 'pix' | 'dinheiro'; criadoEm: number;
  estado: 'criando_pix' | 'aguardando_pix' | 'pago' | 'encerrado'; motivo?: string; fiscalPendente: boolean;
  documentos: OperacaoFiscal[]; pix?: { imagem: string; codigo: string; expiraEm: string } };
const etapas = [
  { label: 'Carrinho', icon: 'basket', caption: 'Itens e quantidades' },
  { label: 'Pagamento', icon: 'payment', caption: 'Cliente e conferência' },
  { label: 'Resultado', icon: 'documents', caption: 'Pagamento e notas' },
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
  const [busca, setBusca] = useState('');
  const [perfil, setPerfil] = useState('todos');
  const [limite, setLimite] = useState(24);
  const [brunchAberto, setBrunchAberto] = useState(false);
  const categoriasId = useId();
  const [carrinho, setCarrinho] = useState<Linha[]>([]);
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

  useEffect(() => { if (montado.current) titulo.current?.focus(); montado.current = true; }, [etapa]);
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

  const encontrados = catalogo.produtos.filter(item => item.ativo && (perfil === 'todos' || perfil === item.perfil)
    && normalizarBusca(`${item.descricao} ${item.codigo}`).includes(normalizarBusca(busca)));
  const categoriasBrunch = encontrados.some(item => item.perfil === 'brunch')
    ? catalogo.produtos.filter(item => item.ativo && item.perfil === 'brunch') : [];
  const outrosItens = encontrados.filter(item => item.perfil !== 'brunch');
  const podeAdicionar = (item: ProdutoPdv) => item.centavos > 0 && (carrinho.length < 30 || carrinho.some(l => l.item.codigo === item.codigo));
  const totais = carrinho.reduce((total, linha) => {
    total[linha.item.perfil === 'trilha' ? 'servico' : 'produto'] += linha.item.centavos * linha.quantidade;
    return total;
  }, { servico: 0, produto: 0 });
  const total = totais.produto + totais.servico;
  const qtd = carrinho.reduce((soma, linha) => soma + linha.quantidade, 0);
  const empresa = documento.replace(/\D/g, '').length === 14;
  const exigeEndereco = totais.produto > 0 && (empresa || totais.produto >= 1_000_000);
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
    const body = { id: crypto.randomUUID(), meio, confirmado: true, identificar: identificar || exigeEndereco || empresa,
      ...(dadosObrigatorios ? { cliente: { nome, documento } } : {}), ...(exigeEndereco ? { endereco } : {}),
      ...(empresa && contribuinte ? { ie: inscricao, ieTipo: '1' } : {}),
      itens: carrinho.map(({ item, quantidade }) => ({ codigo: item.codigo, quantidade, versao: item.versao, centavos: item.centavos, perfil: item.perfil })) };
    envio.current = body;
    void enviar(body);
  }

  function abrirVenda(vendaId: string) {
    armarConsulta.current = true; pix.current = undefined;
    lembrar(vendaId); setId(vendaId); setVenda(undefined); setErroConsulta(''); setRecentes(undefined); setEtapa(2); setChecagem(n => n + 1);
  }

  function reiniciar() {
    lembrar(''); pix.current = undefined; envio.current = undefined; setId(''); setVenda(undefined); setEtapa(0);
    setNome(''); setDocumento(''); setContribuinte(false); setInscricao(''); setEndereco(enderecoInicial); setIdentificar(false);
    setCarrinho([]); setErro(''); setErroConsulta(''); setStatus(''); setMeio('pix');
  }

  async function abrirRecentes() {
    if (recentes) { setRecentes(undefined); return; }
    try { setRecentes((await (await request('pdv/vendas')).json()).vendas); }
    catch (error) { setErro(erroPdv(error)); }
  }

  const resumoFiscal = <dl className="fiscal-caixa-totais pdv-totais">
    {totais.produto > 0 && <div><dt>{empresa ? 'NF-e' : 'NFC-e'} · Produtos e brunch</dt><dd>{moedaPdv(totais.produto)}</dd></div>}
    {totais.servico > 0 && <div><dt>NFS-e · Serviços</dt><dd>{moedaPdv(totais.servico)}</dd></div>}
    <div><dt>Total da compra</dt><dd>{moedaPdv(total)}</dd></div>
  </dl>;
  return <section className="fiscal-box pdv-caixa" aria-labelledby="pdv-etapa">
    <FiscalHeading icon="sale" title="Venda de balcão" detail="Monte a compra, receba o pagamento e acompanhe os documentos da venda."
      actions={<><button type="button" onClick={() => void abrirRecentes()} aria-expanded={!!recentes}><FiscalGlyph art="history" /> Vendas recentes</button>
        <button type="button" onClick={editarCatalogo}><FiscalGlyph art="catalog" /> Gerenciar produtos</button></>} />
    {recentes && <div className="pdv-recentes"><h3>Vendas recentes</h3>{!recentes.length ? <p>Nenhuma venda de balcão registrada.</p>
      : <ul>{recentes.map(item => <li key={item.id}><button type="button" onClick={() => abrirVenda(item.id)}>
        <span>{new Date(item.criadoEm).toLocaleString('pt-BR')} · {estados[item.estado]}</span><strong>{moedaPdv(item.centavos)}</strong></button></li>)}</ul>}</div>}
    <FiscalSteps steps={etapas} current={etapa} label="Etapas da venda de balcão" />
    <h3 id="pdv-etapa" ref={titulo} tabIndex={-1}>{['Adicionar itens', 'Pagamento e dados fiscais', 'Retorno da venda'][etapa]}</h3>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}

    {etapa === 0 && <div className="pdv-posto"><div className="pdv-vitrine">
      <div className="pdv-filtros"><label><FiscalGlyph art="search" /> Buscar item<input type="search" placeholder="Nome ou código do item" value={busca}
        onChange={e => { setBusca(e.target.value); setLimite(24); }} /></label>
        <label>Tipo<select value={perfil} onChange={e => { setPerfil(e.target.value); setLimite(24); }}><option value="todos">Todos</option>
          {Object.entries(perfisPdv).map(([idPerfil, label]) => <option value={idPerfil} key={idPerfil}>{label}</option>)}</select></label></div>
      {catalogo.carregando && <p role="status">Carregando itens…</p>}
      {catalogo.erro && <p role="alert">{catalogo.erro} <button type="button" onClick={() => setRevisaoCatalogo(n => n + 1)}>Atualizar</button></p>}
      {!catalogo.carregando && !catalogo.erro && !encontrados.length && <p>Nenhum item encontrado.</p>}
      <ul className="pdv-grade">
      {categoriasBrunch.length > 0 && <li className="pdv-grupo-brunch" data-aberto={brunchAberto}>
        <button type="button" aria-label="Escolher categoria do brunch" aria-expanded={brunchAberto} aria-controls={categoriasId}
          onClick={() => setBrunchAberto(aberto => !aberto)}>
          <FotoPdv item={categoriasBrunch[0]} request={request} /><span className="pdv-produto"><strong>Brunch</strong>
            <span><small>{categoriasBrunch.length} {categoriasBrunch.length === 1 ? 'categoria' : 'categorias'}</small><FiscalGlyph art="expand" /></span></span>
        </button>
        <ul id={categoriasId} className="pdv-brunch-categorias" hidden={!brunchAberto}>{brunchAberto && categoriasBrunch.map(item => {
          const categoria = item.descricao.replace(/^brunch\s*/i, '') || item.descricao;
          const quantidade = carrinho.find(linha => linha.item.codigo === item.codigo)?.quantidade ?? 0;
          return <li key={item.codigo}>
            <button type="button" onClick={() => mudarQuantidade(item, 1)} disabled={!podeAdicionar(item)} aria-label={`Adicionar ${item.descricao}`}>
              <span><strong>{categoria}</strong>{quantidade > 0 && <small>{quantidade} no carrinho</small>}</span>
              <b>{item.centavos ? moedaPdv(item.centavos) : 'Definir preço'}</b><span className="pdv-adicionar" aria-hidden="true">+</span>
            </button>
          </li>;
        })}</ul>
      </li>}
      {outrosItens.slice(0, limite).map(item => <li key={item.codigo}>
        <button type="button" onClick={() => mudarQuantidade(item, 1)} aria-label={`Adicionar ${item.descricao}`} disabled={!podeAdicionar(item)}>
          <FotoPdv item={item} request={request} /><span className="pdv-produto"><small>{perfisPdv[item.perfil]}</small><strong>{item.descricao}</strong>
            <span><b>{item.centavos ? moedaPdv(item.centavos) : 'Definir preço'}</b><span className="pdv-adicionar" aria-hidden="true">+</span></span></span>
        </button>
      </li>)}</ul>
      {outrosItens.length > limite && <button type="button" onClick={() => setLimite(n => n + 24)}>Mostrar mais itens</button>}
    </div><aside className="pdv-carrinho" aria-label="Carrinho da venda"><h4><FiscalGlyph art="basket" /> Carrinho <span aria-live="polite">{qtd}</span></h4>
      {!carrinho.length ? <p>Selecione um item do catálogo para começar.</p> : <ul>{carrinho.map(({ item, quantidade }) => <li key={item.codigo}>
        <div><strong>{item.descricao}</strong><small>{moedaPdv(item.centavos)} por unidade</small></div>
        <div><button type="button" aria-label={`Diminuir ${item.descricao}`} onClick={() => mudarQuantidade(item, -1)}>−</button><span>{quantidade}</span>
          <button type="button" aria-label={`Aumentar ${item.descricao}`} onClick={() => mudarQuantidade(item, 1)}>+</button></div>
      </li>)}</ul>}
      <div className="pdv-carrinho-total"><span>Total</span><strong aria-live="polite">{moedaPdv(total)}</strong></div>
      <button type="button" className="fiscal-primary" disabled={!total} onClick={() => { setErro(''); setEtapa(1); }}>Revisar e pagar <FiscalGlyph art="forward" /></button>
    </aside></div>}

    {etapa === 1 && <form onSubmit={confirmar} className="pdv-revisao">
      {resumoFiscal}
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
      {exigeEndereco && <fieldset className="pdv-campos"><legend>Endereço fiscal em Goiás</legend>{enderecoCampos.map(([campo, label]) => <label key={campo}>{label}
        <input required value={endereco[campo]} onChange={e => setEndereco({ ...endereco, [campo]: e.target.value })} /></label>)}</fieldset>}
      {meio === 'dinheiro' && <p className="fiscal-notice">Confirme quando o dinheiro for recebido. As notas desta venda entram na fila de emissão.</p>}
      <div className="pdv-acoes"><button type="button" disabled={ocupado} onClick={() => { setErro(''); setEtapa(0); }}><FiscalGlyph art="back" /> Voltar ao carrinho</button>
        <button type="submit" className="fiscal-primary" disabled={ocupado}>{ocupado ? 'Registrando a venda…' : meio === 'pix' ? 'Gerar QR Code Pix' : 'Confirmar recebimento e emitir'}</button></div>
    </form>}

    {etapa === 2 && <div className="pdv-retorno">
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
      <div className="pdv-acoes"><button type="button" onClick={() => { pix.current = undefined; setChecagem(n => n + 1); }}><FiscalGlyph art="refresh" /> Atualizar</button>
        {envio.current && !venda && <button type="button" disabled={ocupado} onClick={() => envio.current && void enviar(envio.current)}>Confirmar mesma venda</button>}
        {venda && venda.documentos.length > 0 && <button type="button" onClick={() => acompanhar(venda.referenciaVenda)}>Ver em Acompanhamento</button>}
        {venda && <button className="fiscal-primary" type="button" onClick={reiniciar}>{venda.estado === 'aguardando_pix' || venda.estado === 'criando_pix' ? 'Deixar pendente e abrir nova venda' : 'Nova venda'}</button>}
      </div>
    </div>}
  </section>;
}
