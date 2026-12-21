import { FiscalGlyph } from './FiscalGlyph';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { fiscalProfiles, type FiscalProfile } from './fiscalProfiles';
import type { Draft, DraftLink } from './FiscalRascunhos';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import { FiscalCatalogo } from './FiscalCatalogo';
import { FiscalApiError } from './fiscalApi';
import { FiscalEmissaoResultado, type RetornoEmissao } from './FiscalEmissaoResultado';
import { FiscalSteps } from './FiscalSteps';

export type FiscalRequest = (path: string, init?: RequestInit) => Promise<Response>;
export type ModeloFiscal = 'nfse' | 'nfce' | 'nfe';
type Ambiente = 'homologacao' | 'producao';
type Perfil = FiscalProfile;
type PerfilProduto = Exclude<Perfil, 'trilha'>;
const modelos: Record<ModeloFiscal, string> = { nfse: 'NFS-e · serviço', nfce: 'NFC-e · consumidor (65)', nfe: 'NF-e · nota completa (55)' };
const dinheiro = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export const centavos = (v: string) => {
  const dec = v.trim().includes(',') ? v.trim().replace(/\./g, '').replace(',', '.') : v.trim();
  return /^\d+(?:\.\d{1,2})?$/.test(dec) ? Math.round(Number(dec) * 100) : 0;
};
const textoValor = (v: number) => v > 0 ? (v / 100).toFixed(2).replace('.', ',') : '';
const mensagem = (e: unknown) => e instanceof Error ? e.message : 'Não foi possível concluir esta operação.';
const json = (body: unknown, method = 'POST'): RequestInit => ({ method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
const meios = [
  ['dinheiro', 'Dinheiro'], ['pix', 'Pix'], ['pix_estatico', 'Pix estático'], ['cartao_credito', 'Cartão de crédito'],
  ['cartao_debito', 'Cartão de débito'], ['boleto', 'Boleto'],
];
const classFields = [
  ['ncm', 'NCM', 8], ['cfop', 'CFOP', 4], ['csosn', 'CSOSN', 3], ['origem', 'Origem', 1],
  ['pis', 'CST PIS', 2], ['cofins', 'CST COFINS', 2], ['cest', 'CEST (se aplicável)', 7],
] as const;
type Tributos = Record<(typeof classFields)[number][0], string>;
export type Catalogo = Tributos & { codigo: string; descricao: string; centavos: number; unidade: string; perfil: Perfil };
export type Linha = Tributos & { id: string; codigo: string; descricao: string; preco: string; quantidade: string; unidade: string; perfil: PerfilProduto };
type Regras = { trilha: { servico: string; cnae: string; nbs: string; configuracaoId: string; semRetencao?: boolean; aprovada: boolean }; brunch: Tributos & { aprovada: boolean } };
type Previa = { token: string; ambiente: Ambiente; centavos: number; modelo: ModeloFiscal; referenciaVenda?: string; descricao: string };
const gerarLinha = (perfil: PerfilProduto): Linha => ({
  id: globalThis.crypto.randomUUID(), perfil, codigo: '', descricao: perfil === 'brunch' ? 'Brunch Gastronômico' : '',
  preco: '', quantidade: '1', unidade: 'UN', ncm: '', cfop: '', csosn: '', origem: '', pis: '', cofins: '', cest: '',
});
const etapasEmissao = [
  { label: 'Venda', title: 'Itens e valores', icon: 'sale', caption: 'Itens, quantidades e preços', detalhe: 'Escolha o tipo de venda e informe o valor cobrado no balcão.' },
  { label: 'Dados fiscais', title: 'Cliente e dados fiscais', icon: 'identity', caption: 'Cliente e forma de pagamento', detalhe: 'Preencha os dados exigidos para o modelo escolhido.' },
  { label: 'Revisão', title: 'Revisão da nota', icon: 'review', caption: 'Confira antes de emitir', detalhe: 'Confira os itens, o total e o ambiente antes de enviar.' },
] as const;

export type CorrecaoFiscal = { referenciaVenda: string; modelo: ModeloFiscal; centavos: number; motivo?: string };

export function FiscalBalcao({ request, acompanhar, regras, abrirCatalogo, saldo, perfilInicial = 'balcao', draft, correcao, draftEnabled, podeEmitirOficial = true }:
  { request: FiscalRequest; acompanhar: (filtro?: string) => void; regras: () => void; abrirCatalogo?: () => void; saldo: number | null; perfilInicial?: Perfil; draft?: Draft; correcao?: CorrecaoFiscal; draftEnabled?: boolean; podeEmitirOficial?: boolean }) {
  const initial = draft?.dados;
  const [perfil, setPerfil] = useState<Perfil>(initial?.perfil ?? perfilInicial);
  const [modeloProduto, setModeloProduto] = useState<'nfce' | 'nfe'>((correcao?.modelo ?? initial?.modelo) === 'nfe' ? 'nfe' : 'nfce');
  const modelo = perfil === 'trilha' ? 'nfse' : modeloProduto;
  const [ambiente, setAmbiente] = useState<Ambiente>(correcao ? 'producao' : initial?.ambiente ?? 'homologacao');
  const [etapa, setEtapa] = useState(1);
  const [catalogo, setCatalogo] = useState<Catalogo[]>([]);
  const [config, setConfig] = useState<Regras | null>(null);
  const [linhas, setLinhas] = useState<Linha[]>(() => initial && initial.perfil !== 'trilha'
    ? initial.linhas.map(item => ({ ...gerarLinha(initial.perfil === 'brunch' ? 'brunch' : 'balcao'), ...item })) : []);
  const [descricao, setDescricao] = useState(initial?.descricao || 'Visitação à Trilha Vagafogo');
  const [valorServico, setValorServico] = useState(initial?.valorServico ?? '');
  const [competencia, setCompetencia] = useState(initial?.competencia ?? '');
  const [nome, setNome] = useState('');
  const [documento, setDocumento] = useState('');
  const [tomadorNaoIdentificado, setTomadorNaoIdentificado] = useState(false);
  const [ieTipo, setIeTipo] = useState('9');
  const [ie, setIe] = useState('');
  const [pagamento, setPagamento] = useState(initial?.pagamento ?? 'dinheiro');
  const [vinculo, setVinculo] = useState({ cnpj: '', autorizacao: '', integrado: false });
  const [endereco, setEndereco] = useState({ logradouro: '', numero: '', bairro: '', municipio: '', codigo_municipio: '', cep: '', uf: 'GO' });
  const [referenciaVenda, setReferenciaVenda] = useState(correcao?.referenciaVenda ?? initial?.referenciaVenda ?? '');
  const [vendaAvulsaConferida, setVendaAvulsaConferida] = useState(false);
  const [classificacaoConferida, setClassificacaoConferida] = useState(false);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [busy, setBusy] = useState(false);
  const [retorno, setRetorno] = useState<RetornoEmissao>();
  const [erro, setErro] = useState('');
  const [draftLink, setDraftLink] = useState<DraftLink | null>(draft ? { id: draft.id, versao: draft.versao } : null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftFeedback, setDraftFeedback] = useState('');
  const [catalogStatus, setCatalogStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
  const wizardHeading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(etapa);
  useEffect(() => {
    if (previousStep.current !== etapa) wizardHeading.current?.focus();
    previousStep.current = etapa;
  }, [etapa]);
  useEffect(() => {
    let ativo = true;
    Promise.allSettled([
      request('emissao/catalogo').then(r => r.json()), request('emissao/configuracao').then(r => r.json()),
    ]).then(([cat, cfg]) => {
      if (!ativo) return;
      if (cat.status === 'fulfilled') setCatalogo(Array.isArray(cat.value.itens) ? cat.value.itens : []);
      setCatalogStatus(cat.status === 'fulfilled' ? 'loaded' : 'error');
      if (cfg.status === 'fulfilled') setConfig(cfg.value.config);
    });
    return () => { ativo = false; };
  }, [request]);
  const itensCatalogo = catalogo.filter(i => (i.perfil === 'trilha') === (perfil === 'trilha'));
  const semTomador = modelo === 'nfse' && tomadorNaoIdentificado;
  const total = modelo === 'nfse' ? centavos(valorServico) : linhas.reduce((sum, row) => sum + centavos(row.preco) * (Number(row.quantidade) || 0), 0);
  const exigirEndereco = modelo === 'nfe' || (modelo === 'nfce' && total >= 1000000);
  const eletronico = ['pix', 'pix_estatico', 'cartao_credito', 'cartao_debito'].includes(pagamento);
  const selecionarPerfil = (next: Perfil) => {
    if (next === perfil) return;
    setPerfil(next); setClassificacaoConferida(false); setErro('');
  };
  const setLinha = (id: string, key: keyof Linha, value: string) => setLinhas(list => list.map(row => row.id === id ? { ...row, [key]: value } : row));
  function usarCatalogo(item: Catalogo) {
    if (item.perfil === 'trilha') {
      setDescricao(item.descricao);
      setValorServico(textoValor(item.centavos));
    } else {
      if (linhas.length >= 30) return;
      const p = item.perfil;
      setLinhas(prev => [...prev, { ...gerarLinha(p), ...item, perfil: p, preco: textoValor(item.centavos) }]);
    }
    setClassificacaoConferida(false);
  }
  async function saveDraft() {
    if (busy || savingDraft) return;
    setSavingDraft(true); setErro(''); setDraftFeedback('');
    try {
      const dados = { perfil, modelo, ambiente, linhas: modelo === 'nfse' ? [] : linhas, descricao, valorServico, competencia, pagamento, referenciaVenda };
      const response = await request(draftLink ? `rascunhos/${draftLink.id}` : 'rascunhos', json({ dados, versao: draftLink?.versao }, draftLink ? 'PUT' : 'POST'));
      setDraftLink(await response.json());
      setDraftFeedback('Rascunho salvo. Os dados do cliente e do comprovante são preenchidos ao retomar.');
      if (etapa === 3) { setPrevia(null); setEtapa(2); }
    } catch (e) { setErro(mensagem(e)); }
    finally { setSavingDraft(false); }
  }
  async function avancar(e: FormEvent) {
    e.preventDefault(); setErro('');
    if (etapa === 1) {
      if (!(total > 0) || (!linhas.length && modelo !== 'nfse')) { setErro('Informe pelo menos um item com quantidade e valor ou preencha o valor do serviço.'); return; }
      setEtapa(2); return;
    }
    if (etapa !== 2) return;
    setBusy(true);
    try {
      const itens = modelo === 'nfse' ? [] : linhas.map(row => ({ ...row, centavos: centavos(row.preco), quantidade: Number(row.quantidade) }));
      const payload = { perfil, modelo, ambiente, nome: semTomador ? '' : nome, documento: semTomador ? '' : documento, endereco,
        pagamento, vinculo, ieTipo, ie, competencia, ...(semTomador ? { tomadorNaoIdentificado: true } : {}),
        descricao: modelo === 'nfse' ? descricao : '', centavos: total, itens, referenciaVenda, vendaAvulsaConferida, classificacaoConferida, ...(draftLink ? { rascunho: draftLink } : {}) };
      setPrevia(await (await request('emissao/previa', json(payload))).json());
      setEtapa(3);
    } catch (e) { setRetorno({ tipo: 'erro', fase: 'revisao', mensagem: mensagem(e) }); }
    finally { setBusy(false); }
  }
  async function emitir() {
    if (busy || savingDraft || retorno || !previa || (previa.ambiente === 'producao' && !podeEmitirOficial)) return;
    setBusy(true); setErro('');
    setRetorno({ tipo: 'enviando' });
    try {
      const response = await request('emissao/confirmar', {
        ...json({ token: previa.token, confirmado: true }), signal: AbortSignal.timeout(20_000),
      });
      const { id } = await response.json();
      if (typeof id !== 'string' || !id) throw new Error('O servidor não retornou a referência da operação.');
      if (previa.ambiente === 'producao') setDraftLink(null);
      setRetorno({ tipo: 'registrada', id });
    } catch (e) {
      const erroConfirmado = e instanceof FiscalApiError && [400, 401, 403, 404, 409, 422].includes(e.status);
      setRetorno({ tipo: 'erro', fase: erroConfirmado ? 'confirmacao' : 'incerta',
        mensagem: erroConfirmado ? mensagem(e) : 'A comunicação foi interrompida antes de o painel receber a confirmação.' });
    }
    finally { setBusy(false); }
  }
  function corrigir() {
    setPrevia(null);
    setEtapa(2);
    setRetorno(undefined);
  }
  function fecharRetorno() {
    const referencia = previa?.referenciaVenda || referenciaVenda.trim();
    if (retorno?.tipo === 'registrada') acompanhar(referencia || retorno.id);
    else if (retorno?.tipo === 'erro' && retorno.fase === 'incerta') acompanhar(referencia);
    else if (retorno?.tipo === 'erro' && retorno.fase === 'confirmacao') corrigir();
    else setRetorno(undefined);
  }
  const step = etapasEmissao[etapa - 1];
  return <section className="fiscal-box fiscal-wizard">
    <div className="fiscal-box-heading">
      <div className="fiscal-section-title"><FiscalIcon icon={step.icon} /><div><h2 ref={wizardHeading} tabIndex={-1}>{step.title}</h2><p>{step.detalhe}</p></div></div>
    </div>
    <FiscalSteps steps={etapasEmissao} current={etapa - 1} label="Etapas da emissão" />
    {correcao && <div className="fiscal-notice">
      <strong>Corrigir nota · {correcao.referenciaVenda}</strong>
      <p>Valor da tentativa anterior {dinheiro(correcao.centavos)}. Use os dados da venda para preencher e revisar a correção.</p>
      {correcao.motivo && <p>{correcao.motivo}</p>}
    </div>}
    {saldo === 0 && <p className="fiscal-notice">O Notas Dev está sem créditos. Você pode preparar a nota e testar em homologação, conforme o cadastro do modelo. <a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Ver créditos ↗</a></p>}
    {erro && <p role="alert" className="fiscal-alert">{erro}</p>}
    {draftFeedback && <p role="status" className="fiscal-success">{draftFeedback}</p>}
    <form onSubmit={avancar}>
      {etapa === 1 && <>
        <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="basket" /> Tipo de venda</legend>
        <div className="fiscal-choice-row" aria-label="Tipo de venda">
          {fiscalProfiles.filter(({ id }) => !correcao || (id === 'trilha') === (correcao.modelo === 'nfse')).map(({ id, title, description, icon }) => (
            <button key={id} type="button" aria-pressed={perfil === id} onClick={() => selecionarPerfil(id)}>
              <img src={icon} alt="" width="42" height="42" /><span><strong>{title}</strong><small>{description}</small></span>
            </button>
          ))}
        </div>
        {perfil !== 'trilha' && <p className="fiscal-help">Adicione brunch, bebidas e outros produtos na mesma nota. Ingressos da trilha são emitidos em NFS-e.</p>}
        </fieldset>
        <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="settings" /> Ambiente e documento</legend>
        <div className="fiscal-form-grid">
          <label>Ambiente<select value={ambiente} disabled={!!correcao} onChange={e => { setAmbiente(e.target.value as Ambiente); setVendaAvulsaConferida(false); }}><option value="homologacao">Homologação · sem valor fiscal</option><option value="producao">Produção · nota oficial</option></select></label>
          <label>Modelo<select value={modelo} disabled={perfil === 'trilha' || !!correcao} onChange={e => setModeloProduto(e.target.value === 'nfe' ? 'nfe' : 'nfce')}>
            {Object.entries(modelos).filter(([id]) => perfil === 'trilha' ? id === 'nfse' : id !== 'nfse').map(([id, nomeModelo]) => <option key={id} value={id}>{nomeModelo}</option>)}
          </select></label>
        </div>
        </fieldset>
        <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="catalog" /> {perfil === 'trilha' ? 'Serviço prestado' : 'Itens da nota'}</legend>
        {catalogo.length > 0 && <FiscalCatalogo key={perfil} itens={itensCatalogo} trilha={perfil === 'trilha'}
          limite={perfil !== 'trilha' && linhas.length >= 30} onAdd={usarCatalogo} />}
        {catalogStatus === 'loading' && <p className="fiscal-help" role="status">Carregando catálogo…</p>}
        {catalogStatus === 'error' && <p role="alert" className="fiscal-help">Catálogo indisponível. Você ainda pode preencher a venda manualmente.</p>}
        {catalogStatus === 'loaded' && catalogo.length === 0 && <div className="fiscal-help">Catálogo vazio. {abrirCatalogo && <button type="button" onClick={abrirCatalogo}>Importar catálogo <FiscalGlyph art="forward" /></button>}</div>}
        {perfil === 'trilha' ? <div className="fiscal-form-grid">
          <label>Descrição do serviço<input required maxLength={2000} value={descricao} onChange={e => setDescricao(e.target.value)} /></label>
          <label>Valor total (R$)<input required inputMode="decimal" value={valorServico} placeholder="0,00" onChange={e => setValorServico(e.target.value)} /></label>
        </div> : <>
          {linhas.map((row, i) => <fieldset className="fiscal-line" key={row.id}>
            <legend>Item {i + 1} · {row.perfil === 'brunch' ? 'Brunch' : 'Produto'}</legend>
            <div className="fiscal-line-fields">
              <label>Descrição<input required maxLength={120} value={row.descricao} onChange={e => setLinha(row.id, 'descricao', e.target.value)} /></label>
              <label>Qtd.<input type="number" required min={1} max={9999} step={1} value={row.quantidade} onChange={e => setLinha(row.id, 'quantidade', e.target.value)} /></label>
              <label>Unitário (R$)<input required inputMode="decimal" value={row.preco} placeholder="0,00" onChange={e => setLinha(row.id, 'preco', e.target.value)} /></label>
              <button type="button" aria-label={`Remover item ${i + 1}`} onClick={() => setLinhas(l => l.filter(item => item.id !== row.id))}><FiscalGlyph art="trash" /></button>
            </div>
            {row.perfil === 'balcao' ? <details className="fiscal-line-tax" open={!row.ncm || undefined}>
              <summary>Classificação fiscal do item</summary>
              <div className="fiscal-tax-grid">
                {classFields.map(([k, label, max]) => <label key={k}>{label}<input inputMode="numeric" maxLength={max} value={row[k]} onChange={e => { setLinha(row.id, k, e.target.value); setClassificacaoConferida(false); }} /></label>)}
                <label>Unidade<input maxLength={6} value={row.unidade} onChange={e => setLinha(row.id, 'unidade', e.target.value)} /></label>
              </div>
            </details> : <p className="fiscal-help">O brunch usa a regra fiscal cadastrada no painel. Os códigos antigos do CSV não serão enviados.</p>}
          </fieldset>)}
          <button type="button" onClick={() => setLinhas(prev => [...prev, gerarLinha(perfil)])} disabled={linhas.length >= 30}><FiscalGlyph art="add" /> Adicionar item avulso</button>
        </>}
        </fieldset>
      </>}
      {etapa === 2 && <>
        <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="identity" /> Identificação do cliente</legend>
        {modelo === 'nfse' && <div className="fiscal-form-grid">
          <label>Identificação do cliente<select value={semTomador ? 'nao_identificado' : 'identificado'}
            onChange={e => {
              const semIdentificacao = e.target.value === 'nao_identificado';
              setTomadorNaoIdentificado(semIdentificacao);
              if (semIdentificacao) { setNome(''); setDocumento(''); }
            }}>
            <option value="identificado">Identificado</option><option value="nao_identificado">Sem identificação</option>
          </select></label>
          {semTomador && <p className="fiscal-help">Use esta opção quando a operação permitir emitir a NFS-e sem identificar o cliente.</p>}
        </div>}
        {!semTomador && <div className="fiscal-form-grid">
          <label>CPF ou CNPJ{modelo === 'nfce' && !exigirEndereco ? ' (opcional)' : ''}<input required={modelo !== 'nfce' || exigirEndereco} inputMode="numeric" maxLength={18} value={documento} autoComplete="off" onChange={e => setDocumento(e.target.value)} /></label>
          <label>Nome ou razão social{modelo === 'nfce' && !exigirEndereco ? ' (opcional)' : ''}<input required={modelo !== 'nfce' || exigirEndereco} maxLength={modelo === 'nfse' ? 200 : 60} value={nome} onChange={e => setNome(e.target.value)} /></label>
          {modelo === 'nfe' && <><label>Situação da inscrição estadual<select value={ieTipo} onChange={e => setIeTipo(e.target.value)}><option value="9">Não contribuinte</option><option value="1">Contribuinte com IE</option><option value="2">Contribuinte isento</option></select></label>
            {ieTipo === '1' && <label>Inscrição estadual do comprador<input required inputMode="numeric" maxLength={14} value={ie} onChange={e => setIe(e.target.value)} /></label>}</>}
        </div>}
        {exigirEndereco && <fieldset className="fiscal-line"><legend>Endereço fiscal em Goiás</legend><div className="fiscal-form-grid">
          {([['logradouro','Rua ou avenida'], ['numero','Número'], ['bairro','Bairro'], ['cep','CEP'], ['municipio','Município'], ['codigo_municipio','Código IBGE (7 dígitos)']] as const).map(([k, label]) =>
            <label key={k}>{label}<input required value={endereco[k]} inputMode={k === 'cep' || k === 'codigo_municipio' ? 'numeric' : undefined} maxLength={k === 'codigo_municipio' ? 7 : k === 'cep' ? 9 : 60} onChange={e => setEndereco(prev => ({ ...prev, [k]: e.target.value }))} /></label>)}
        </div></fieldset>}
        </fieldset>
        <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="payment" /> {modelo === 'nfse' ? 'Dados do serviço' : 'Venda e pagamento'}</legend>
        <div className="fiscal-form-grid">
          {ambiente === 'producao' && <div className="fiscal-sale-reference">
            <label>Referência da venda<input required readOnly={!!correcao} placeholder="Ex.: BALCAO-1045" maxLength={80} value={referenciaVenda} onChange={e => setReferenciaVenda(e.target.value)} />
              <small>Use o número do pedido ou da comanda. Se for corrigir uma nota rejeitada, mantenha a referência original.</small></label>
            {!referenciaVenda.trim() && <button type="button" onClick={() => {
              setReferenciaVenda(`BALCAO-${globalThis.crypto.randomUUID().replaceAll('-', '').slice(0, 16).toUpperCase()}`);
              setErro('');
            }}>Gerar referência para venda sem comanda</button>}
          </div>}
          {modelo === 'nfse' ? <label>Competência do serviço<input type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} /></label>
            : <label>Forma de pagamento<select value={pagamento} onChange={e => setPagamento(e.target.value)}>{meios.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
        </div>
        {modelo !== 'nfse' && eletronico && <fieldset className="fiscal-line">
          <legend>Vínculo do pagamento</legend><p className="fiscal-help">Use os dados do comprovante: instituição de pagamento e código de autorização. Não preencha número ou dados do cartão.</p>
          <div className="fiscal-form-grid">
            <label>CNPJ da instituição<input required={ambiente === 'producao'} inputMode="numeric" maxLength={18} value={vinculo.cnpj} onChange={e => setVinculo(v => ({ ...v, cnpj: e.target.value }))} /></label>
            <label>Código da transação / autorização<input required={ambiente === 'producao'} maxLength={32} value={vinculo.autorizacao} onChange={e => setVinculo(v => ({ ...v, autorizacao: e.target.value }))} /></label>
          </div>
          <label className="fiscal-check"><input type="checkbox" checked={vinculo.integrado} onChange={e => setVinculo(v => ({ ...v, integrado: e.target.checked }))} /> Pagamento registrado em terminal integrado ao sistema</label>
        </fieldset>}
        </fieldset>
        {ambiente === 'producao' && <fieldset className="fiscal-stage-block">
          <legend><FiscalGlyph art="security" /> Conferência para emissão oficial</legend>
          {((modelo === 'nfse' && !config?.trilha.aprovada) || (modelo !== 'nfse' && linhas.some(l => l.perfil === 'brunch') && !config?.brunch.aprovada)) &&
            <div className="fiscal-notice"><strong>Aprovação fiscal pendente</strong><p>Revise a regra com a contabilidade antes de emitir oficialmente.</p><button type="button" onClick={regras}>Abrir regras fiscais <FiscalGlyph art="forward" /></button></div>}
          {modelo !== 'nfse' && linhas.some(l => l.perfil === 'balcao') && <label className="fiscal-check"><input type="checkbox" required checked={classificacaoConferida} onChange={e => setClassificacaoConferida(e.target.checked)} /> Conferi a classificação de todos os produtos da venda.</label>}
          <label className="fiscal-check"><input type="checkbox" required checked={vendaAvulsaConferida} onChange={e => setVendaAvulsaConferida(e.target.checked)} /> É uma venda de balcão. Nenhuma outra nota foi emitida para ela no Asaas, CPlug ou outro emissor.</label>
        </fieldset>}
      </>}
      {etapa === 3 && previa && <div className="fiscal-review">
        <span className="fiscal-eyebrow">{previa.ambiente === 'producao' ? 'PRODUÇÃO · DOCUMENTO OFICIAL' : 'HOMOLOGAÇÃO · SEM VALOR FISCAL'}</span>
        <h3>{modelos[previa.modelo]}</h3>
        <dl><div><dt>Venda</dt><dd>{previa.referenciaVenda || 'Teste'}</dd></div><div><dt>Cliente</dt><dd>{nome || 'Não identificado'}</dd></div>
          <div><dt>CPF/CNPJ</dt><dd>{documento || '—'}</dd></div>
          {modelo !== 'nfse' && <div><dt>Pagamento</dt><dd>{meios.find(([id]) => id === pagamento)?.[1]}</dd></div>}
          <div><dt>Total</dt><dd className="fiscal-review-total">{dinheiro(previa.centavos)}</dd></div></dl>
        {modelo === 'nfse' ? <p>{descricao}</p> : <ul>{linhas.map(l => <li key={l.id}>{l.quantidade} × {l.descricao} · {dinheiro(centavos(l.preco))} por unidade</li>)}</ul>}
      </div>}
      <div className="fiscal-wizard-footer"><span>Total <strong>{dinheiro(total)}</strong></span><div>
        {etapa > 1 && <button type="button" disabled={busy || savingDraft} onClick={() => { setEtapa(e => e - 1); setErro(''); setPrevia(null); }}><FiscalGlyph art="back" /> Voltar</button>}
        {draftEnabled && <button type="button" disabled={busy || savingDraft || (!linhas.length && !valorServico && !referenciaVenda)} onClick={() => void saveDraft()}>{savingDraft ? 'Salvando…' : 'Salvar rascunho'}</button>}
        {etapa < 3 ? <button className="fiscal-primary" disabled={busy || savingDraft} type="submit">{busy ? 'Preparando…' : etapa === 1 ? 'Continuar' : 'Revisar nota'} <FiscalGlyph art="forward" /></button>
          : ambiente === 'producao' && !podeEmitirOficial ? <small>Um administrador fiscal confirma a emissão oficial.</small>
          : <button className="fiscal-primary" disabled={busy || savingDraft} type="button" onClick={() => void emitir()}><FiscalGlyph art="issue" /> {busy ? 'Enviando…' : ambiente === 'producao' ? 'Emitir nota oficial' : 'Enviar teste'}</button>}
      </div></div>
    </form>
    {retorno && <FiscalEmissaoResultado request={request} retorno={retorno} modelo={modelo} modeloLabel={modelos[modelo]}
      ambiente={previa?.ambiente ?? ambiente} total={previa?.centavos ?? total} referencia={previa?.referenciaVenda || referenciaVenda.trim()}
      onAcompanhar={acompanhar} onCorrigir={corrigir} onClose={fecharRetorno} />}
  </section>;
}

export function FiscalRegras({ request, refresh }: { request: FiscalRequest; refresh: number }) {
  const [config, setConfig] = useState<Regras | null>(null);
  const [emitente, setEmitente] = useState<{ ie: boolean; crt: string | null; csc: boolean; cscHomologacao: boolean; seriesProducao: { modelo: string; serie: number }[] } | null>(null);
  const [status, setStatus] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let ativo = true;
    request('emissao/configuracao').then(r => r.json()).then(r => { if (ativo) setConfig(r.config); }).catch(e => { if (ativo) setErro(mensagem(e)); });
    return () => { ativo = false; };
  }, [request]);
  useEffect(() => {
    let ativo = true;
    request('emissao/emitente').then(r => r.json()).then(r => { if (ativo) setEmitente(r); }).catch(() => {});
    return () => { ativo = false; };
  }, [request, refresh]);
  async function salvar(e: FormEvent) {
    e.preventDefault(); setBusy(true); setStatus(''); setErro('');
    try {
      setConfig((await (await request('emissao/configuracao', json(config, 'PUT'))).json()).config);
      setStatus('Regras fiscais salvas.');
    } catch (e) { setErro(mensagem(e)); }
    finally { setBusy(false); }
  }
  return <article className="fiscal-box fiscal-rule-box" id="fiscal-regras" aria-labelledby="fiscal-rule-title">
    <FiscalHeading icon="settings" id="fiscal-rule-title" title="Regras fiscais de balcão"
      detail="Confira o cadastro estadual e revise com a contabilidade os modelos de brunch e trilha usados neste painel." />
    <h3 className="fiscal-subhead"><FiscalGlyph art="security" /> Cadastro para NF-e e NFC-e</h3>
    <div className="fiscal-issuer">
      {[['Inscrição estadual', emitente?.ie], ['Simples (CRT 1)', emitente ? String(emitente.crt) === '1' : undefined], ['CSC de produção', emitente?.csc], ['CSC de teste', emitente?.cscHomologacao]].map(([label, ok]) =>
        <div key={String(label)}><strong>{label}</strong><small>{ok === undefined ? 'Não consultado' : ok ? 'Cadastrado' : 'Pendente'}</small></div>)}
      <a href="https://notas.dev/app/emitente" target="_blank" rel="noopener noreferrer">Abrir cadastro do emitente ↗</a>
    </div>
    {emitente && <p className="fiscal-help">{emitente.seriesProducao.length
      ? `Séries de produção: ${emitente.seriesProducao.map(s => `${s.modelo.toUpperCase()} · ${s.serie}`).join(' | ')}.`
      : 'Nenhuma série de produção para NF-e ou NFC-e. Defina com a contabilidade uma numeração separada do CPlug.'}</p>}
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {status && <p className="fiscal-success" role="status"><FiscalGlyph art="approved" /> {status}</p>}
    {config && <form onSubmit={salvar}>
      <fieldset className="fiscal-stage-block"><legend><FiscalGlyph art="review" /> Trilha · NFS-e</legend>
        <p className="fiscal-help">O modelo começa com os códigos da nota de serviço já emitida. O Notas Dev aplica a configuração de ISS e tributos da empresa ou da combinação indicada.</p>
        <div className="fiscal-form-grid">
          {([['servico','Código nacional do serviço'], ['cnae','CNAE'], ['nbs','NBS'], ['configuracaoId','ID de configuração no Notas Dev (opcional)']] as const).map(([k, label]) => <label key={k}>{label}
            <input required={k !== 'configuracaoId'} value={config.trilha[k]} onChange={e => setConfig(c => c && ({ ...c, trilha: { ...c.trilha, [k]: e.target.value, aprovada: false } }))} />
          </label>)}
        </div>
        <label className="fiscal-check"><input type="checkbox" checked={config.trilha.semRetencao === true} onChange={e => setConfig({ ...config, trilha: { ...config.trilha, semRetencao: e.target.checked, aprovada: false } })} /> Emitir a trilha sem retenção de ISS</label>
        <label className="fiscal-check"><input type="checkbox" checked={config.trilha.aprovada} onChange={e => setConfig({ ...config, trilha: { ...config.trilha, aprovada: e.target.checked } })} /> A contabilidade confirmou serviço, competência, ISS, retenções e tributos.</label>
      </fieldset>
      <fieldset className="fiscal-stage-block"><legend><FiscalGlyph art="sale" /> Brunch · NFC-e ou NF-e</legend>
        <p className="fiscal-help">Os itens de brunch usam a classificação aprovada abaixo. Confirme os códigos e os tributos com a contabilidade antes de salvar a aprovação.</p>
        <div className="fiscal-tax-grid">{classFields.map(([k, label, max]) => <label key={k}>{label}
          <input inputMode="numeric" maxLength={max} value={config.brunch[k]} onChange={e => setConfig(c => c && ({ ...c, brunch: { ...c.brunch, [k]: e.target.value, aprovada: false } }))} />
        </label>)}</div>
        <label className="fiscal-check"><input type="checkbox" checked={config.brunch.aprovada} onChange={e => setConfig({ ...config, brunch: { ...config.brunch, aprovada: e.target.checked } })} /> A contabilidade confirmou a classificação do brunch e os tributos aplicáveis.</label>
      </fieldset>
      <button type="submit" className="fiscal-primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar regras fiscais'}</button>
    </form>}
  </article>;
}

export function FiscalImportarCatalogo({ request }: { request: FiscalRequest }) {
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [catalogo, setCatalogo] = useState<{ total: number; atualizadoEm: number | null }>({ total: 0, atualizadoEm: null });
  const [importando, setImportando] = useState(false);
  const [importacao, setImportacao] = useState('');
  const [erroImportacao, setErroImportacao] = useState('');
  useEffect(() => {
    let ativo = true;
    request('emissao/catalogo').then(r => r.json()).then(r => {
      if (ativo) setCatalogo({ total: r.total ?? r.itens?.length ?? 0, atualizadoEm: r.atualizadoEm ?? null });
    }).catch(error => { if (ativo) setErroImportacao(mensagem(error)); });
    return () => { ativo = false; };
  }, [request]);
  async function importar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!arquivo || importando) return;
    const form = e.currentTarget;
    setImportando(true); setImportacao(''); setErroImportacao('');
    try {
      if (arquivo.size > 650_000 || !arquivo.name.toLowerCase().endsWith('.csv')) throw new Error('Selecione uma planilha .csv de até 650 KB.');
      const bytes = await arquivo.arrayBuffer();
      let csv: string;
      try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { csv = new TextDecoder('windows-1252').decode(bytes); }
      const resultado = await (await request('emissao/catalogo', json({ csv }, 'PUT'))).json();
      setCatalogo(resultado); setImportacao(`${resultado.total} itens importados · ${resultado.ativos} disponíveis no caixa.`);
      setArquivo(null); form.reset();
    } catch (err) { setErroImportacao(mensagem(err)); }
    finally { setImportando(false); }
  }
  return <section className="fiscal-box fiscal-rule-box" id="fiscal-catalogo" aria-labelledby="fiscal-catalogo-title">
    <FiscalHeading icon="catalog" tone="sand" id="fiscal-catalogo-title" title="Importar catálogo do CPlug"
      detail="Selecione o relatório do CPlug ou a planilha corrigida. As edições feitas no PDV têm prioridade sobre a planilha." />
    <p className="fiscal-help">{catalogo.total ? `${catalogo.total} itens cadastrados${catalogo.atualizadoEm ? ` · atualizado em ${new Date(catalogo.atualizadoEm).toLocaleString('pt-BR')}` : ''}` : 'Nenhum catálogo importado.'}</p>
    <form onSubmit={importar}>
      <div className="fiscal-catalog fiscal-import">
        <label>Relatório de produtos (.csv)<input type="file" accept=".csv,text/csv" required onChange={e => setArquivo(e.target.files?.[0] ?? null)} /></label>
        <button type="submit" disabled={!arquivo || importando}><FiscalGlyph art="catalog" /> {importando ? 'Importando…' : catalogo.total ? 'Atualizar da planilha' : 'Importar catálogo'}</button>
      </div>
      {importacao && <p className="fiscal-success" role="status">{importacao}</p>}
      {erroImportacao && <p className="fiscal-alert" role="alert">{erroImportacao}</p>}
    </form>
  </section>;
}
