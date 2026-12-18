import { useEffect, useState, type FormEvent } from 'react';
import { FaArrowLeft, FaArrowRight, FaCheckCircle, FaFileInvoice, FaPlus, FaSearch, FaTrashAlt } from 'react-icons/fa';

export type FiscalRequest = (path: string, init?: RequestInit) => Promise<Response>;
export type ModeloFiscal = 'nfse' | 'nfce' | 'nfe';
type Ambiente = 'homologacao' | 'producao';
type Perfil = 'trilha' | 'brunch' | 'balcao';
const modelos: Record<ModeloFiscal, string> = { nfse: 'NFS-e · serviço', nfce: 'NFC-e · consumidor (65)', nfe: 'NF-e · nota completa (55)' };
const dinheiro = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const centavos = (v: string) => {
  const dec = v.trim().includes(',') ? v.trim().replace(/\./g, '').replace(',', '.') : v.trim();
  return /^\d+(?:\.\d{1,2})?$/.test(dec) ? Math.round(Number(dec) * 100) : 0;
};
const textoValor = (v: number) => v > 0 ? (v / 100).toFixed(2).replace('.', ',') : '';
const normalizar = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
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
type Catalogo = Tributos & { codigo: string; descricao: string; centavos: number; unidade: string; perfil: Perfil };
type Linha = Tributos & { id: string; codigo: string; descricao: string; preco: string; quantidade: string; unidade: string; perfil: 'brunch' | 'balcao' };
type Regras = { trilha: { servico: string; cnae: string; nbs: string; configuracaoId: string; aprovada: boolean }; brunch: Tributos & { aprovada: boolean } };
type Previa = { token: string; ambiente: Ambiente; centavos: number; modelo: ModeloFiscal; referenciaVenda?: string; descricao: string };
const gerarLinha = (perfil: 'brunch' | 'balcao'): Linha => ({
  id: globalThis.crypto.randomUUID(), perfil, codigo: '', descricao: perfil === 'brunch' ? 'Brunch Gastronômico' : '',
  preco: '', quantidade: '1', unidade: 'UN', ncm: '', cfop: '', csosn: '', origem: '', pis: '', cofins: '', cest: '',
});

export function FiscalBalcao({ request, acompanhar, regras, saldo }: { request: FiscalRequest; acompanhar: () => void; regras: () => void; saldo: number | null }) {
  const [perfil, setPerfil] = useState<Perfil>('balcao');
  const [modelo, setModelo] = useState<ModeloFiscal>('nfce');
  const [ambiente, setAmbiente] = useState<Ambiente>('homologacao');
  const [etapa, setEtapa] = useState(1);
  const [catalogo, setCatalogo] = useState<Catalogo[]>([]);
  const [config, setConfig] = useState<Regras | null>(null);
  const [busca, setBusca] = useState('');
  const [codigo, setCodigo] = useState('');
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [descricao, setDescricao] = useState('Visitação à Trilha Vagafogo');
  const [valorServico, setValorServico] = useState('');
  const [competencia, setCompetencia] = useState('');
  const [nome, setNome] = useState('');
  const [documento, setDocumento] = useState('');
  const [ieTipo, setIeTipo] = useState('9');
  const [ie, setIe] = useState('');
  const [pagamento, setPagamento] = useState('dinheiro');
  const [vinculo, setVinculo] = useState({ cnpj: '', autorizacao: '', integrado: false });
  const [endereco, setEndereco] = useState({ logradouro: '', numero: '', bairro: '', municipio: '', codigo_municipio: '', cep: '', uf: 'GO' });
  const [referenciaVenda, setReferenciaVenda] = useState('');
  const [vendaAvulsaConferida, setVendaAvulsaConferida] = useState(false);
  const [classificacaoConferida, setClassificacaoConferida] = useState(false);
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  useEffect(() => {
    let ativo = true;
    Promise.allSettled([
      request('emissao/catalogo').then(r => r.json()), request('emissao/configuracao').then(r => r.json()),
    ]).then(([cat, cfg]) => {
      if (!ativo) return;
      if (cat.status === 'fulfilled') setCatalogo(Array.isArray(cat.value.itens) ? cat.value.itens : []);
      else setAviso('Catálogo indisponível. Você ainda pode preencher um item avulso.');
      if (cfg.status === 'fulfilled') setConfig(cfg.value.config);
    });
    return () => { ativo = false; };
  }, [request]);
  const selecionados = catalogo.filter(i => i.perfil === perfil && normalizar(`${i.codigo} ${i.descricao}`).includes(normalizar(busca.trim())));
  const total = modelo === 'nfse' ? centavos(valorServico) : linhas.reduce((sum, row) => sum + centavos(row.preco) * (Number(row.quantidade) || 0), 0);
  const exigirEndereco = modelo === 'nfe' || (modelo === 'nfce' && total >= 1000000);
  const eletronico = ['pix', 'pix_estatico', 'cartao_credito', 'cartao_debito'].includes(pagamento);
  const selecionarPerfil = (next: Perfil) => {
    if (next === perfil) return;
    setPerfil(next); setModelo(next === 'trilha' ? 'nfse' : 'nfce');
    setLinhas([]); setCodigo(''); setBusca(''); setValorServico(''); setClassificacaoConferida(false); setErro('');
  };
  const setLinha = (id: string, key: keyof Linha, value: string) => setLinhas(list => list.map(row => row.id === id ? { ...row, [key]: value } : row));
  function usarCatalogo() {
    const item = selecionados.find(i => i.codigo === codigo);
    if (!item) return;
    if (perfil === 'trilha') {
      setDescricao(item.descricao);
      setValorServico(textoValor(item.centavos));
    } else {
      const p = perfil === 'brunch' ? 'brunch' : 'balcao';
      setLinhas(prev => [...prev, { ...gerarLinha(p), ...item, perfil: p, preco: textoValor(item.centavos) }]);
    }
    setCodigo(''); setClassificacaoConferida(false);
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
      const itens = linhas.map(row => ({ ...row, centavos: centavos(row.preco), quantidade: Number(row.quantidade) }));
      const payload = { perfil, modelo, ambiente, nome, documento, endereco, pagamento, vinculo, ieTipo, ie, competencia,
        descricao, centavos: total, itens, referenciaVenda, vendaAvulsaConferida, classificacaoConferida };
      setPrevia(await (await request('emissao/previa', json(payload))).json());
      setEtapa(3);
    } catch (e) { setErro(mensagem(e)); }
    finally { setBusy(false); }
  }
  async function emitir() {
    if (busy || !previa) return;
    setBusy(true); setErro('');
    try {
      await request('emissao/confirmar', json({ token: previa.token, confirmado: true }));
      acompanhar();
    } catch (e) { setErro(mensagem(e)); }
    finally { setBusy(false); }
  }
  return <section className="fiscal-box fiscal-wizard">
    <div className="fiscal-box-heading">
      <div><span className="fiscal-eyebrow">BALCÃO · NOTA MANUAL</span><h2>Nova nota fiscal</h2><p>Use para vendas presenciais ainda sem nota. Vendas do Asaas continuam no Asaas.</p></div>
      <span className="fiscal-step-count">{etapa} de 3</span>
    </div>
    <ol className="fiscal-wizard-steps" aria-label="Etapas da emissão">
      {['Venda', 'Dados fiscais', 'Revisão'].map((s, i) => <li key={s} aria-current={etapa === i + 1 ? 'step' : undefined}><span>{etapa > i + 1 ? '✓' : i + 1}</span>{s}</li>)}
    </ol>
    {saldo === 0 && <p className="fiscal-notice">O Notas Dev está sem créditos. Você pode preparar a nota e testar em homologação, conforme o cadastro do modelo. <a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Ver créditos ↗</a></p>}
    {aviso && <p className="fiscal-help">{aviso}</p>}
    {erro && <p role="alert" className="fiscal-alert">{erro}</p>}
    <form onSubmit={avancar}>
      {etapa === 1 && <>
        <div className="fiscal-choice-row" aria-label="Tipo de venda">
          {([['balcao', 'Produtos de balcão', 'Bebidas, alimentos e outros itens'], ['brunch', 'Brunch', 'Refeição servida no local'], ['trilha', 'Trilha', 'Visitação · nota de serviço']] as const).map(([id, titulo, detalhe]) =>
            <button key={id} type="button" aria-pressed={perfil === id} onClick={() => selecionarPerfil(id)}><strong>{titulo}</strong><small>{detalhe}</small></button>)}
        </div>
        <div className="fiscal-form-grid">
          <label>Ambiente<select value={ambiente} onChange={e => { setAmbiente(e.target.value as Ambiente); setVendaAvulsaConferida(false); }}><option value="homologacao">Homologação · sem valor fiscal</option><option value="producao">Produção · nota oficial</option></select></label>
          <label>Modelo<select value={modelo} disabled={perfil === 'trilha'} onChange={e => setModelo(e.target.value as ModeloFiscal)}>
            {Object.entries(modelos).filter(([id]) => perfil === 'trilha' ? id === 'nfse' : id !== 'nfse').map(([id, nomeModelo]) => <option key={id} value={id}>{nomeModelo}</option>)}
          </select></label>
        </div>
        <div className="fiscal-catalog">
          <label><span><FaSearch /> Buscar no catálogo CPlug</span><input type="search" placeholder="Nome ou código do item" value={busca} onChange={e => { setBusca(e.target.value); setCodigo(''); }} /></label>
          <label>Item de referência<select value={codigo} onChange={e => setCodigo(e.target.value)}><option value="">Selecione ({selecionados.length})</option>{selecionados.map(i => <option key={i.codigo} value={i.codigo}>{i.codigo} · {i.descricao}</option>)}</select></label>
          <button type="button" onClick={usarCatalogo} disabled={!codigo}><FaPlus /> Usar item</button>
        </div>
        {catalogo.length > 0 ? <p className="fiscal-help">Valores e códigos do CSV são referências. Confira a venda real e a classificação fiscal antes de emitir.</p>
          : <div className="fiscal-help">Você pode preencher um item avulso ou <button type="button" onClick={regras}>importar o catálogo do CPlug <FaArrowRight /></button></div>}
        {perfil === 'trilha' ? <div className="fiscal-form-grid">
          <label>Descrição do serviço<input required maxLength={2000} value={descricao} onChange={e => setDescricao(e.target.value)} /></label>
          <label>Valor total (R$)<input required inputMode="decimal" value={valorServico} placeholder="0,00" onChange={e => setValorServico(e.target.value)} /></label>
        </div> : <>
          {linhas.map((row, i) => <fieldset className="fiscal-line" key={row.id}>
            <legend>Item {i + 1}</legend>
            <div className="fiscal-line-fields">
              <label>Descrição<input required maxLength={120} value={row.descricao} onChange={e => setLinha(row.id, 'descricao', e.target.value)} /></label>
              <label>Qtd.<input type="number" required min={1} max={9999} step={1} value={row.quantidade} onChange={e => setLinha(row.id, 'quantidade', e.target.value)} /></label>
              <label>Unitário (R$)<input required inputMode="decimal" value={row.preco} placeholder="0,00" onChange={e => setLinha(row.id, 'preco', e.target.value)} /></label>
              <button type="button" aria-label={`Remover item ${i + 1}`} onClick={() => setLinhas(l => l.filter(item => item.id !== row.id))}><FaTrashAlt /></button>
            </div>
            {row.perfil === 'balcao' ? <details className="fiscal-line-tax" open={!row.ncm || undefined}>
              <summary>Classificação fiscal do item</summary>
              <div className="fiscal-tax-grid">
                {classFields.map(([k, label, max]) => <label key={k}>{label}<input inputMode="numeric" maxLength={max} value={row[k]} onChange={e => { setLinha(row.id, k, e.target.value); setClassificacaoConferida(false); }} /></label>)}
                <label>Unidade<input maxLength={6} value={row.unidade} onChange={e => setLinha(row.id, 'unidade', e.target.value)} /></label>
              </div>
            </details> : <p className="fiscal-help">O brunch usa a regra fiscal cadastrada no painel. Os códigos antigos do CSV não serão enviados.</p>}
          </fieldset>)}
          <button type="button" onClick={() => setLinhas(prev => [...prev, gerarLinha(perfil)])} disabled={linhas.length >= 30}><FaPlus /> Adicionar item avulso</button>
        </>}
      </>}
      {etapa === 2 && <>
        <div className="fiscal-form-grid">
          <label>CPF ou CNPJ{modelo === 'nfce' && !exigirEndereco ? ' (opcional)' : ''}<input required={modelo !== 'nfce' || exigirEndereco} inputMode="numeric" maxLength={18} value={documento} autoComplete="off" onChange={e => setDocumento(e.target.value)} /></label>
          <label>Nome ou razão social{modelo === 'nfce' && !exigirEndereco ? ' (opcional)' : ''}<input required={modelo !== 'nfce' || exigirEndereco} maxLength={modelo === 'nfse' ? 200 : 60} value={nome} onChange={e => setNome(e.target.value)} /></label>
          {ambiente === 'producao' && <label>Referência da venda<input required placeholder="Ex.: BALCAO-1045" maxLength={80} value={referenciaVenda} onChange={e => setReferenciaVenda(e.target.value)} /><small>Use o código do pedido ou da comanda. Evita emissão duplicada.</small></label>}
          {modelo === 'nfse' ? <label>Competência do serviço<input type="month" value={competencia} onChange={e => setCompetencia(e.target.value)} /></label>
            : <label>Forma de pagamento<select value={pagamento} onChange={e => setPagamento(e.target.value)}>{meios.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
          {modelo === 'nfe' && <><label>Situação da inscrição estadual<select value={ieTipo} onChange={e => setIeTipo(e.target.value)}><option value="9">Não contribuinte</option><option value="1">Contribuinte com IE</option><option value="2">Contribuinte isento</option></select></label>
            {ieTipo === '1' && <label>Inscrição estadual do comprador<input required inputMode="numeric" maxLength={14} value={ie} onChange={e => setIe(e.target.value)} /></label>}</>}
        </div>
        {exigirEndereco && <fieldset className="fiscal-line"><legend>Endereço fiscal em Goiás</legend><div className="fiscal-form-grid">
          {([['logradouro','Rua ou avenida'], ['numero','Número'], ['bairro','Bairro'], ['cep','CEP'], ['municipio','Município'], ['codigo_municipio','Código IBGE (7 dígitos)']] as const).map(([k, label]) =>
            <label key={k}>{label}<input required value={endereco[k]} inputMode={k === 'cep' || k === 'codigo_municipio' ? 'numeric' : undefined} maxLength={k === 'codigo_municipio' ? 7 : k === 'cep' ? 9 : 60} onChange={e => setEndereco(prev => ({ ...prev, [k]: e.target.value }))} /></label>)}
        </div></fieldset>}
        {modelo !== 'nfse' && eletronico && <fieldset className="fiscal-line">
          <legend>Vínculo do pagamento</legend><p className="fiscal-help">Use os dados do comprovante: instituição de pagamento e código de autorização. Não preencha número ou dados do cartão.</p>
          <div className="fiscal-form-grid">
            <label>CNPJ da instituição<input required={ambiente === 'producao'} inputMode="numeric" maxLength={18} value={vinculo.cnpj} onChange={e => setVinculo(v => ({ ...v, cnpj: e.target.value }))} /></label>
            <label>Código da transação / autorização<input required={ambiente === 'producao'} maxLength={32} value={vinculo.autorizacao} onChange={e => setVinculo(v => ({ ...v, autorizacao: e.target.value }))} /></label>
          </div>
          <label className="fiscal-check"><input type="checkbox" checked={vinculo.integrado} onChange={e => setVinculo(v => ({ ...v, integrado: e.target.checked }))} /> Pagamento registrado em terminal integrado ao sistema</label>
        </fieldset>}
        {ambiente === 'producao' && <>
          {((perfil === 'trilha' && !config?.trilha.aprovada) || (perfil === 'brunch' && !config?.brunch.aprovada)) &&
            <div className="fiscal-notice"><strong>Aprovação fiscal pendente</strong><p>Revise a regra com a contabilidade antes de emitir oficialmente.</p><button type="button" onClick={regras}>Abrir regras fiscais <FaArrowRight /></button></div>}
          {linhas.some(l => l.perfil === 'balcao') && <label className="fiscal-check"><input type="checkbox" required checked={classificacaoConferida} onChange={e => setClassificacaoConferida(e.target.checked)} /> Conferi a classificação de todos os produtos da venda.</label>}
          <label className="fiscal-check"><input type="checkbox" required checked={vendaAvulsaConferida} onChange={e => setVendaAvulsaConferida(e.target.checked)} /> É uma venda de balcão. Nenhuma outra nota foi emitida para ela no Asaas, CPlug ou outro emissor.</label>
        </>}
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
        {etapa > 1 && <button type="button" disabled={busy} onClick={() => { setEtapa(e => e - 1); setErro(''); setPrevia(null); }}><FaArrowLeft /> Voltar</button>}
        {etapa < 3 ? <button className="fiscal-primary" disabled={busy} type="submit">{busy ? 'Preparando…' : etapa === 1 ? 'Continuar' : 'Revisar nota'} <FaArrowRight /></button>
          : <button className="fiscal-primary" disabled={busy} type="button" onClick={() => void emitir()}><FaFileInvoice /> {busy ? 'Enviando…' : ambiente === 'producao' ? 'Emitir nota oficial' : 'Enviar teste'}</button>}
      </div></div>
    </form>
  </section>;
}

export function FiscalRegras({ request }: { request: FiscalRequest }) {
  const [config, setConfig] = useState<Regras | null>(null);
  const [emitente, setEmitente] = useState<{ ie: boolean; crt: string | null; csc: boolean; cscHomologacao: boolean; seriesProducao: { modelo: string; serie: number }[] } | null>(null);
  const [status, setStatus] = useState('');
  const [erro, setErro] = useState('');
  const [busy, setBusy] = useState(false);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [catalogo, setCatalogo] = useState<{ total: number; atualizadoEm: number | null }>({ total: 0, atualizadoEm: null });
  const [importando, setImportando] = useState(false);
  const [importacao, setImportacao] = useState('');
  const [erroImportacao, setErroImportacao] = useState('');
  useEffect(() => {
    let ativo = true;
    request('emissao/configuracao').then(r => r.json()).then(r => { if (ativo) setConfig(r.config); }).catch(e => { if (ativo) setErro(mensagem(e)); });
    request('emissao/emitente').then(r => r.json()).then(r => { if (ativo) setEmitente(r); }).catch(() => {});
    request('emissao/catalogo').then(r => r.json()).then(r => {
      if (ativo) setCatalogo({ total: Array.isArray(r.itens) ? r.itens.length : 0, atualizadoEm: r.atualizadoEm ?? null });
    }).catch(() => {});
    return () => { ativo = false; };
  }, [request]);
  async function salvar(e: FormEvent) {
    e.preventDefault(); setBusy(true); setStatus(''); setErro('');
    try {
      setConfig((await (await request('emissao/configuracao', json(config, 'PUT'))).json()).config);
      setStatus('Regras fiscais salvas.');
    } catch (e) { setErro(mensagem(e)); }
    finally { setBusy(false); }
  }
  async function importar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!arquivo || importando) return;
    const form = e.currentTarget;
    setImportando(true); setImportacao(''); setErroImportacao('');
    try {
      if (arquivo.size > 650_000 || !arquivo.name.toLowerCase().endsWith('.csv')) throw new Error('Selecione o relatório .csv do CPlug, com até 650 KB.');
      const bytes = await arquivo.arrayBuffer();
      let csv: string;
      try { csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { csv = new TextDecoder('windows-1252').decode(bytes); }
      const resultado = await (await request('emissao/catalogo', json({ csv }, 'PUT'))).json();
      setCatalogo(resultado); setImportacao(`${resultado.total} itens disponíveis na emissão manual.`);
      setArquivo(null); form.reset();
    } catch (e) { setErroImportacao(mensagem(e)); }
    finally { setImportando(false); }
  }
  return <article className="fiscal-box fiscal-rule-box"><span className="fiscal-eyebrow">EMISSÃO MANUAL</span><h3>Regras fiscais de balcão</h3>
    <p>Revise os modelos com a contabilidade. Salvar aqui não altera as emissões existentes do Asaas nem do CPlug.</p>
    <div className="fiscal-issuer">
      {[['Inscrição estadual', emitente?.ie], ['Simples (CRT 1)', emitente ? String(emitente.crt) === '1' : undefined], ['CSC de produção', emitente?.csc], ['CSC de teste', emitente?.cscHomologacao]].map(([label, ok]) =>
        <div key={String(label)}><strong>{label}</strong><small>{ok === undefined ? 'Não consultado' : ok ? 'Cadastrado' : 'Pendente'}</small></div>)}
      <a href="https://notas.dev/app/emitente" target="_blank" rel="noopener noreferrer">Abrir cadastro do emitente ↗</a>
    </div>
    {emitente && <p className="fiscal-help">{emitente.seriesProducao.length
      ? `Séries de produção: ${emitente.seriesProducao.map(s => `${s.modelo.toUpperCase()} · ${s.serie}`).join(' | ')}.`
      : 'Nenhuma série de produção para NF-e ou NFC-e. Defina com a contabilidade uma numeração separada do CPlug.'}</p>}
    <form className="fiscal-line" onSubmit={importar}>
      <h4>Catálogo privado do CPlug</h4>
      <p className="fiscal-help">{catalogo.total ? `${catalogo.total} itens cadastrados · atualização em ${new Date(catalogo.atualizadoEm || 0).toLocaleString('pt-BR')}.`
        : 'Nenhum catálogo importado. Use o relatório de produtos do CPlug para preencher as notas mais rápido.'}</p>
      <div className="fiscal-catalog fiscal-import">
        <label>Relatório de produtos (.csv)<input type="file" accept=".csv,text/csv" required onChange={e => setArquivo(e.target.files?.[0] ?? null)} /></label>
        <button type="submit" disabled={!arquivo || importando}>{importando ? 'Importando…' : catalogo.total ? 'Substituir catálogo' : 'Importar catálogo'}</button>
      </div>
      <small>A importação atualiza apenas as referências de produtos. Ela não emite notas e não importa vendas.</small>
      {importacao && <p className="fiscal-success" role="status">{importacao}</p>}
      {erroImportacao && <p className="fiscal-alert" role="alert">{erroImportacao}</p>}
    </form>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {status && <p className="fiscal-success" role="status"><FaCheckCircle /> {status}</p>}
    {config && <form onSubmit={salvar}>
      <fieldset className="fiscal-line"><legend>Trilha · NFS-e</legend>
        <p className="fiscal-help">O modelo começa com os códigos da nota de serviço já emitida. O Notas Dev aplica a configuração de ISS e tributos da empresa ou da combinação indicada.</p>
        <div className="fiscal-form-grid">
          {([['servico','Código nacional do serviço'], ['cnae','CNAE'], ['nbs','NBS'], ['configuracaoId','ID de configuração no Notas Dev (opcional)']] as const).map(([k, label]) => <label key={k}>{label}
            <input required={k !== 'configuracaoId'} value={config.trilha[k]} onChange={e => setConfig(c => c && ({ ...c, trilha: { ...c.trilha, [k]: e.target.value, aprovada: false } }))} />
          </label>)}
        </div>
        <label className="fiscal-check"><input type="checkbox" checked={config.trilha.aprovada} onChange={e => setConfig({ ...config, trilha: { ...config.trilha, aprovada: e.target.checked } })} /> A contabilidade confirmou serviço, competência, ISS, retenções e tributos.</label>
      </fieldset>
      <fieldset className="fiscal-line"><legend>Brunch · NFC-e ou NF-e</legend>
        <p className="fiscal-notice">O CPlug veio com NCM 19042000, CFOP 5102 e CST 99 de PIS e COFINS. A orientação anterior indica NCM 21069090 e CFOP 5101. Confirme a regra e os CSTs antes de marcar como aprovada.</p>
        <div className="fiscal-tax-grid">{classFields.map(([k, label, max]) => <label key={k}>{label}
          <input inputMode="numeric" maxLength={max} value={config.brunch[k]} onChange={e => setConfig(c => c && ({ ...c, brunch: { ...c.brunch, [k]: e.target.value, aprovada: false } }))} />
        </label>)}</div>
        <label className="fiscal-check"><input type="checkbox" checked={config.brunch.aprovada} onChange={e => setConfig({ ...config, brunch: { ...config.brunch, aprovada: e.target.checked } })} /> A contabilidade confirmou a classificação do brunch e os tributos aplicáveis.</label>
      </fieldset>
      <button type="submit" className="fiscal-primary" disabled={busy}>{busy ? 'Salvando…' : 'Salvar regras fiscais'}</button>
    </form>}
  </article>;
}
