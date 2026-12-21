import { useEffect, useRef, useState } from 'react';
import type { FiscalRequest } from './FiscalBalcao';
import { FiscalGlyph } from './FiscalGlyph';
import { FotoPdv, iconesPdv, moedaPdv, normalizarBusca, perfisPdv, type ProdutoPdv } from './FiscalPdvCatalogo';

export type LinhaPdv = { item: ProdutoPdv; quantidade: number };
type EditarQuantidade = (item: ProdutoPdv, delta: number) => void;
type PerfilCatalogo = 'todos' | ProdutoPdv['perfil'];
const filtrosCatalogo: PerfilCatalogo[] = ['todos', 'balcao', 'brunch', 'trilha'];
const nomeFiltro = (perfil: PerfilCatalogo) => perfil === 'todos' ? 'Todos os tipos' : perfisPdv[perfil];

function usePaginacao(total: number, busca = '') {
  const lista = useRef<HTMLDivElement>(null);
  const [página, setPágina] = useState(0);
  const [linhas, setLinhas] = useState(6);
  const páginas = Math.max(1, Math.ceil(total / linhas));
  const atual = Math.min(página, páginas - 1);
  useEffect(() => setPágina(0), [busca]);
  useEffect(() => {
    const elemento = lista.current;
    if (!elemento || typeof ResizeObserver === 'undefined') return;
    const resize = new ResizeObserver(([entrada]) => {
      const altura = entrada.contentRect.height;
      if (altura <= 0) return;
      const estilos = getComputedStyle(elemento);
      const linha = parseFloat(estilos.getPropertyValue('--pdv-altura-linha'));
      const gap = parseFloat(estilos.getPropertyValue('--pdv-espaco-linhas'));
      setLinhas(Math.max(1, Math.floor((altura + gap) / (linha + gap))));
    });
    resize.observe(elemento);
    return () => resize.disconnect();
  }, []);
  return { lista, atual, páginas, de: atual * linhas, até: (atual + 1) * linhas, setPágina };
}

function PaginacaoCaixa({ total, título, página }: { total: number; título: string; página: ReturnType<typeof usePaginacao> }) {
  const { atual, páginas, de, até, setPágina } = página;
  return <div className="pdv-paginacao" aria-label={título}>
    <span aria-live="polite">{total > 0 ? `${de + 1}–${Math.min(até, total)} de ${total} ${total === 1 ? 'item' : 'itens'}` : '0 itens'}</span>
    <div>
      <button type="button" aria-label={`Página anterior de ${título}`} disabled={atual === 0} onClick={() => setPágina(atual - 1)}><FiscalGlyph art="back" /></button>
      <button type="button" aria-label={`Próxima página de ${título}`} disabled={atual + 1 >= páginas} onClick={() => setPágina(atual + 1)}><FiscalGlyph art="forward" /></button>
    </div>
  </div>;
}

function QuantidadeCaixa({ item, quantidade, podeAdicionar, editar, compra = false }: {
  item?: ProdutoPdv; quantidade: number; podeAdicionar: boolean; editar: EditarQuantidade; compra?: boolean;
}) {
  const descricao = item?.descricao ?? 'Brunch';
  return <div className="pdv-quantidade" data-tem-itens={quantidade > 0}>
    <button type="button" disabled={!item || !quantidade} aria-label={`${compra ? 'Diminuir' : 'Retirar'} ${descricao}`}
      onClick={() => { if (item) editar(item, -1); }}>−</button>
    <span aria-label={`Quantidade de ${descricao}`}>{quantidade}</span>
    <button type="button" disabled={!item || !podeAdicionar || quantidade >= 9999} aria-label={`${compra ? 'Aumentar' : 'Adicionar'} ${descricao}`}
      onClick={() => { if (item) editar(item, 1); }}>+</button>
  </div>;
}

function BrunchNoCatalogo({ categorias, quantidades, podeAdicionar, editar, request }: {
  categorias: ProdutoPdv[]; quantidades: Map<string, number>; podeAdicionar: (item: ProdutoPdv) => boolean; editar: EditarQuantidade; request: FiscalRequest;
}) {
  const [codigo, setCodigo] = useState('');
  const selecionado = categorias.find(item => item.codigo === codigo);
  const quantidade = selecionado ? quantidades.get(selecionado.codigo) ?? 0 : 0;
  return <li className="pdv-linha-catalogo pdv-linha-brunch" data-na-compra={quantidade > 0}>
    <FotoPdv item={categorias[0]} request={request} rotuloSemFoto="BR" />
    <div className="pdv-linha-descricao"><strong>Brunch</strong>
      <div className="pdv-brunch-escolha">
        <select aria-label="Escolher categoria do brunch" value={selecionado?.codigo ?? ''} onChange={event => {
          const categoria = categorias.find(item => item.codigo === event.target.value);
          if (!categoria) { setCodigo(''); return; }
          setCodigo(categoria.codigo);
          if (podeAdicionar(categoria)) editar(categoria, 1);
        }}>
          <option value="">Escolher categoria</option>
          {categorias.map(item => <option value={item.codigo} key={item.codigo} disabled={!podeAdicionar(item) && item.codigo !== codigo}>
            {item.descricao.replace(/^brunch\s*/i, '') || item.descricao} · {moedaPdv(item.centavos)}
          </option>)}
        </select>
        <span className="pdv-seta-select" aria-hidden="true" />
      </div>
    </div>
    <QuantidadeCaixa item={selecionado} quantidade={quantidade} podeAdicionar={!!selecionado && podeAdicionar(selecionado)} editar={editar} />
  </li>;
}

function FiltroCatalogo({ perfil, alterar }: { perfil: PerfilCatalogo; alterar: (perfil: PerfilCatalogo) => void }) {
  const menu = useRef<HTMLDetailsElement>(null);
  const gatilho = useRef<HTMLElement>(null);
  function fechar() {
    if (menu.current) menu.current.open = false;
    gatilho.current?.focus({ preventScroll: true });
  }
  return <details className="pdv-filtro-categorias" ref={menu} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget) && menu.current) menu.current.open = false;
  }} onKeyDown={event => { if (event.key === 'Escape' && menu.current?.open) fechar(); }}>
    <summary ref={gatilho} aria-label={`Filtrar catálogo por tipo, ${nomeFiltro(perfil)}`}>
      <FiscalGlyph art="filter" />
      <span>{perfil === 'todos' ? 'Todos' : nomeFiltro(perfil)}</span><span className="pdv-seta-select" aria-hidden="true" />
    </summary>
    <div className="pdv-filtro-opcoes" aria-label="Tipos de item">{filtrosCatalogo.map(opcao => <button type="button" key={opcao}
      aria-label={`Filtrar: ${nomeFiltro(opcao)}`} aria-pressed={opcao === perfil} onClick={() => { alterar(opcao); fechar(); }}>
      {opcao !== 'todos' && <img src={iconesPdv[opcao]} alt="" />}
      {nomeFiltro(opcao)}
    </button>)}</div>
  </details>;
}

export function CatalogoNoCaixa({ produtos, carrinho, carregando, erro, atualizar, editar, request }: {
  produtos: ProdutoPdv[]; carrinho: LinhaPdv[]; carregando: boolean; erro: string; atualizar: () => void; editar: EditarQuantidade; request: FiscalRequest;
}) {
  const [busca, setBusca] = useState('');
  const [perfil, setPerfil] = useState<PerfilCatalogo>('todos');
  const termo = normalizarBusca(busca);
  const encontrados = produtos.filter(item => item.ativo && (perfil === 'todos' || perfil === item.perfil)
    && normalizarBusca(`${item.descricao} ${item.codigo}`).includes(termo));
  const brunch = encontrados.some(item => item.perfil === 'brunch') ? produtos.filter(item => item.ativo && item.perfil === 'brunch') : [];
  const outros = encontrados.filter(item => item.perfil !== 'brunch');
  const linhas = brunch.length ? [null, ...outros] : outros;
  const página = usePaginacao(linhas.length, `${perfil}:${termo}`);
  const quantidades = new Map(carrinho.map(linha => [linha.item.codigo, linha.quantidade]));
  const podeAdicionar = (item: ProdutoPdv) => item.centavos > 0 && (quantidades.has(item.codigo) || carrinho.length < 30)
    && (quantidades.get(item.codigo) ?? 0) < 9999;

  return <aside className="pdv-bandeja pdv-vitrine" aria-labelledby="pdv-catalogo-titulo">
    <div className="pdv-catalogo-barra">
      <h4 id="pdv-catalogo-titulo"><FiscalGlyph art="catalog" /> Catálogo</h4>
      <div className="pdv-filtros-caixa">
        <label className="pdv-busca-caixa"><FiscalGlyph art="search" />
          <input type="search" aria-label="Buscar item" placeholder="Nome ou código" value={busca} onChange={event => setBusca(event.target.value)} />
        </label>
        <FiltroCatalogo perfil={perfil} alterar={setPerfil} />
      </div>
    </div>
    <div className="pdv-pagina-itens" ref={página.lista}>
      {carregando && <p role="status">Carregando itens…</p>}
      {erro && <p role="alert">{erro} <button type="button" onClick={atualizar}>Atualizar</button></p>}
      {!carregando && !erro && !linhas.length && <p>Nenhum item encontrado.</p>}
      <ul className="pdv-lista-caixa">{linhas.slice(página.de, página.até).map(item => {
        if (!item) return <BrunchNoCatalogo key="brunch" categorias={brunch} quantidades={quantidades} podeAdicionar={podeAdicionar} editar={editar} request={request} />;
        const quantidade = quantidades.get(item.codigo) ?? 0;
        return <li key={item.codigo} className="pdv-linha-catalogo" data-na-compra={quantidade > 0}>
          <FotoPdv item={item} request={request} />
          <div className="pdv-linha-descricao"><strong title={item.descricao}>{item.descricao}</strong>
            <div className="pdv-item-detalhes"><small>{item.centavos ? moedaPdv(item.centavos) : 'Definir preço'}</small>
              <span title={`Código ${item.codigo}`}>{item.codigo}</span></div>
          </div>
          <QuantidadeCaixa item={item} quantidade={quantidade} podeAdicionar={podeAdicionar(item)} editar={editar} />
        </li>;
      })}</ul>
    </div>
    <PaginacaoCaixa total={linhas.length} título="catálogo" página={página} />
  </aside>;
}

export function ItensDaCompra({ carrinho, editar }: { carrinho: LinhaPdv[]; editar: EditarQuantidade }) {
  const página = usePaginacao(carrinho.length);
  const quantidade = carrinho.reduce((total, linha) => total + linha.quantidade, 0);
  return <section className="pdv-bandeja pdv-carrinho" aria-labelledby="pdv-itens-titulo">
    <h4 id="pdv-itens-titulo"><FiscalGlyph art="basket" /> Itens da compra <small aria-live="polite">{quantidade}</small></h4>
    <div className="pdv-pagina-itens" ref={página.lista}>
      {carrinho.length === 0 ? <div className="pdv-compra-vazia"><p>Adicione os itens pelo catálogo.</p></div>
        : <ul className="pdv-lista-caixa">{carrinho.slice(página.de, página.até).map(({ item, quantidade }) => <li key={item.codigo} className="pdv-linha-compra">
          <div className="pdv-linha-descricao"><strong title={item.descricao}>{item.descricao}</strong><small>{moedaPdv(item.centavos)} por unidade</small></div>
          <QuantidadeCaixa item={item} quantidade={quantidade} podeAdicionar={true} editar={editar} compra />
          <strong className="pdv-linha-subtotal">{moedaPdv(item.centavos * quantidade)}</strong>
        </li>)}</ul>}
    </div>
    <PaginacaoCaixa total={carrinho.length} título="itens da compra" página={página} />
  </section>;
}
