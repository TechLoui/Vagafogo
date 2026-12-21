import { useEffect, useState, type FormEvent } from 'react';
import { FiscalGlyph } from './FiscalGlyph';
import { FiscalHeading } from './FiscalHeading';
import { centavos, type Catalogo, type FiscalRequest } from './FiscalBalcao';
import { brunchArt, productArt, serviceArt } from './fiscalArtwork';

export type ProdutoPdv = Catalogo & { ativo: boolean; temFoto: boolean; versao: number };
export const perfisPdv = { brunch: 'Brunch', trilha: 'Serviço', balcao: 'Produto' } as const;
export const iconesPdv = { brunch: brunchArt, trilha: serviceArt, balcao: productArt };
export const moedaPdv = (valor: number) => (valor / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const erroPdv = (error: unknown) => error instanceof Error ? error.message : 'Não foi possível concluir a operação.';
export const jsonPdv = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
export const normalizarBusca = (valor: string) => valor.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const camposFiscais = [['ncm', 'NCM', 8], ['cfop', 'CFOP', 4], ['csosn', 'CSOSN', 3], ['origem', 'Origem da mercadoria', 1],
  ['pis', 'CST PIS', 2], ['cofins', 'CST COFINS', 2], ['cest', 'CEST (quando aplicável)', 7]] as const;
const produtoInicial: ProdutoPdv = { codigo: '', descricao: '', ativo: true, temFoto: false, versao: 0,
  perfil: 'balcao', centavos: 0, unidade: 'UN', ncm: '', cfop: '', csosn: '', origem: '0', pis: '', cofins: '', cest: '' };

export function useCatalogoPdv(request: FiscalRequest, revisao = 0) {
  const [produtos, setProdutos] = useState<ProdutoPdv[]>([]);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setCarregando(true); setErro('');
    request('pdv/catalogo', { signal: controller.signal }).then(res => res.json()).then(({ itens }) => {
      if (!controller.signal.aborted) setProdutos(itens);
    }).catch(error => { if (!controller.signal.aborted) setErro(erroPdv(error)); })
      .finally(() => { if (!controller.signal.aborted) setCarregando(false); });
    return () => controller.abort();
  }, [request, revisao]);
  return { produtos, setProdutos, erro, carregando };
}

export function FotoPdv({ item, request, previa, rotuloSemFoto }: { item: ProdutoPdv; request: FiscalRequest; previa?: string | null; rotuloSemFoto?: string }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    setUrl('');
    if (!item.temFoto || previa !== undefined) return;
    const controller = new AbortController();
    let arquivo = '';
    const query = new URLSearchParams({ codigo: item.codigo, versao: String(item.versao) });
    request(`pdv/foto?${query}`, { signal: controller.signal }).then(res => res.blob()).then(blob => {
      if (!controller.signal.aborted) { arquivo = URL.createObjectURL(blob); setUrl(arquivo); }
    }).catch(() => undefined);
    return () => { controller.abort(); if (arquivo) URL.revokeObjectURL(arquivo); };
  }, [item.codigo, item.temFoto, item.versao, request, previa]);
  const foto = previa === undefined ? url : previa;
  const palavras = item.descricao.trim().split(/\s+/);
  const iniciais = palavras.length > 1 ? palavras.slice(0, 2).map(palavra => palavra[0]).join('') : palavras[0].slice(0, 2);
  const codigo = item.codigo.trim();
  const identificador = rotuloSemFoto ?? (/^[\da-z]{1,4}$/i.test(codigo) ? codigo : iniciais);
  return <span className="pdv-foto" data-perfil={item.perfil} aria-hidden="true">
    {foto ? <img src={foto} alt="" loading="lazy" decoding="async" /> : <span className="pdv-foto-identificador">{identificador || '—'}</span>}
  </span>;
}

async function prepararFoto(file: File) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 12 * 1024 * 1024) {
    throw new Error('Escolha uma foto JPG, PNG ou WebP de até 12 MB.');
  }
  const imagem = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    const escala = Math.min(1, 850 / Math.max(imagem.width, imagem.height));
    canvas.width = Math.max(1, Math.round(imagem.width * escala));
    canvas.height = Math.max(1, Math.round(imagem.height * escala));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Não foi possível preparar a foto.');
    ctx.fillStyle = '#f8f5ee';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imagem, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', 0.83);
    if (url.length > 400_000) throw new Error('A foto é muito grande. Escolha uma imagem menor.');
    return url;
  } finally { imagem.close(); }
}

export function FiscalPdvCatalogo({ request, irAoCaixa }: { request: FiscalRequest; irAoCaixa: () => void }) {
  const [revisao, setRevisao] = useState(0);
  const { produtos, setProdutos, erro: erroCarga, carregando } = useCatalogoPdv(request, revisao);
  const [busca, setBusca] = useState('');
  const [perfil, setPerfil] = useState('todos');
  const [limite, setLimite] = useState(30);
  const [produto, setProduto] = useState<ProdutoPdv>();
  const [novo, setNovo] = useState(false);
  const [preco, setPreco] = useState('');
  const [foto, setFoto] = useState<string | null>();
  const [salvando, setSalvando] = useState(false);
  const [preparandoFoto, setPreparandoFoto] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const encontrados = produtos.filter(item => (perfil === 'todos' || item.perfil === perfil)
    && normalizarBusca(`${item.descricao} ${item.codigo}`).includes(normalizarBusca(busca)));

  function editar(item?: ProdutoPdv) {
    setProduto(item ?? produtoInicial); setNovo(!item); setPreco(item ? (item.centavos / 100).toFixed(2).replace('.', ',') : '');
    setFoto(undefined); setErro(''); setAviso('');
  }

  async function salvar(event: FormEvent) {
    event.preventDefault();
    if (!produto || salvando || preparandoFoto) return;
    if (novo && produtos.some(i => i.codigo === produto.codigo.trim())) { setErro('Este código já está cadastrado. Abra o item existente para editar.'); return; }
    setErro(''); setSalvando(true);
    try {
      const salvo: ProdutoPdv = await (await request('pdv/catalogo', jsonPdv('PUT', { ...produto, novo, centavos: centavos(preco),
        ...(foto === undefined ? {} : { foto: foto?.slice(foto.indexOf(',') + 1) ?? null }) }))).json();
      setProdutos(itens => [...itens.filter(i => i.codigo !== salvo.codigo), salvo].sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR')));
      setProduto(undefined); setAviso(`${salvo.descricao} atualizado no catálogo do balcão.`);
    } catch (error) { setErro(erroPdv(error)); }
    finally { setSalvando(false); }
  }

  return <section className="fiscal-box pdv-catalogo">
    <FiscalHeading icon="catalog" title="Produtos e serviços" detail="Atualize preços, fotos e o tipo fiscal de cada item do balcão."
      actions={<><button type="button" onClick={irAoCaixa}><FiscalGlyph art="basket" /> Ir ao caixa</button>
        <button type="button" className="fiscal-primary" onClick={() => editar()} disabled={salvando || preparandoFoto}>Adicionar item</button></>} />
    {aviso && <p role="status" className="fiscal-notice">{aviso}</p>}
    {erroCarga && <p className="fiscal-alert" role="alert">{erroCarga} <button type="button" onClick={() => setRevisao(n => n + 1)}>Atualizar catálogo</button></p>}
    {produto && <form className="pdv-editor" onSubmit={salvar}>
      <h3>{novo ? 'Novo item' : `Editar ${produto.descricao}`}</h3>
      <div className="pdv-editor-layout"><div className="pdv-editor-foto">
        <FotoPdv item={produto} request={request} previa={foto} />
        <label>Foto do item<input type="file" accept="image/jpeg,image/png,image/webp" disabled={salvando || preparandoFoto} onChange={async event => {
          const arquivo = event.target.files?.[0]; if (!arquivo) return;
          setErro(''); setPreparandoFoto(true);
          try { setFoto(await prepararFoto(arquivo)); } catch (error) { setErro(erroPdv(error)); } finally { setPreparandoFoto(false); }
        }} /></label>
        {(foto || (foto === undefined && produto.temFoto)) && <button type="button" disabled={salvando || preparandoFoto} onClick={() => setFoto(null)}>Retirar foto</button>}
      </div><div className="pdv-campos">
        <label>Nome<input required maxLength={120} value={produto.descricao} onChange={e => setProduto({ ...produto, descricao: e.target.value })} /></label>
        <label>Código<input required maxLength={40} readOnly={!novo} value={produto.codigo} onChange={e => setProduto({ ...produto, codigo: e.target.value })} /></label>
        <label>Preço (R$)<input required inputMode="decimal" value={preco} onChange={e => setPreco(e.target.value)} /></label>
        <label>Tipo do item<select value={produto.perfil} onChange={e => setProduto({ ...produto, perfil: e.target.value as ProdutoPdv['perfil'] })}>
          <option value="balcao">Produto · NFC-e / NF-e</option><option value="brunch">Brunch · NFC-e / NF-e</option><option value="trilha">Serviço · NFS-e</option>
        </select></label>
        <label>Unidade<input maxLength={6} value={produto.unidade} onChange={e => setProduto({ ...produto, unidade: e.target.value })} /></label>
        <label className="pdv-check"><input type="checkbox" checked={produto.ativo} onChange={e => setProduto({ ...produto, ativo: e.target.checked })} /> Disponível para venda</label>
      </div></div>
      {produto.perfil === 'balcao' ? <fieldset className="pdv-campos"><legend>Classificação fiscal do produto</legend>
        {camposFiscais.map(([chave, label, tamanho]) => <label key={chave}>{label}<input inputMode="numeric" maxLength={tamanho}
          value={produto[chave]} onChange={e => setProduto({ ...produto, [chave]: e.target.value })} required={produto.ativo && chave !== 'cest'} /></label>)}
      </fieldset> : <p className="fiscal-help">{produto.perfil === 'trilha' ? 'A NFS-e usa a configuração fiscal aprovada de trilha e visitação.' : 'A alimentação usa as regras fiscais do brunch cadastradas no painel.'}</p>}
      {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
      <div className="pdv-acoes"><button type="button" disabled={salvando || preparandoFoto} onClick={() => setProduto(undefined)}>Cancelar</button>
        <button className="fiscal-primary" type="submit" disabled={salvando || preparandoFoto}>{salvando ? 'Salvando…' : preparandoFoto ? 'Preparando foto…' : 'Salvar item'}</button></div>
    </form>}
    <div className="pdv-filtros"><label><FiscalGlyph art="search" /> Buscar item<input type="search" value={busca} onChange={e => { setBusca(e.target.value); setLimite(30); }} placeholder="Nome ou código" /></label>
      <label>Tipo<select value={perfil} onChange={e => { setPerfil(e.target.value); setLimite(30); }}><option value="todos">Todos</option>
        {Object.entries(perfisPdv).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}</select></label></div>
    {carregando && <p role="status">Carregando o catálogo…</p>}
    {!carregando && !erroCarga && produtos.length > 0 && <p className="fiscal-help">{produtos.length} cadastrados · {produtos.filter(item => item.ativo).length} disponíveis no caixa</p>}
    {!carregando && !encontrados.length && !erroCarga && <p>Nenhum item encontrado.</p>}
    <ul className="pdv-grade pdv-grade-gestao">{encontrados.slice(0, limite).map(item => <li key={item.codigo}>
      <FotoPdv request={request} item={item} /><div><small>{perfisPdv[item.perfil]} · {item.codigo}{item.ativo ? '' : ' · Inativo'}</small>
        <strong>{item.descricao}</strong><span>{moedaPdv(item.centavos)}</span></div>
      <button type="button" onClick={() => editar(item)} disabled={salvando || preparandoFoto} aria-label={`Editar ${item.descricao}`}>Editar</button>
    </li>)}</ul>
    {encontrados.length > limite && <button type="button" onClick={() => setLimite(n => n + 30)}>Mostrar mais itens</button>}
  </section>;
}
