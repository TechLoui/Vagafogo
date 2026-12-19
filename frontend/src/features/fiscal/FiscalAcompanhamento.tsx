import { useEffect, useState } from 'react';
import { FaDownload, FaFileAlt, FaSyncAlt } from 'react-icons/fa';
import { LuFileCheck2, LuFileJson, LuFiles, LuListChecks, LuReceiptText, LuSearch, LuSlidersHorizontal, LuTrees } from 'react-icons/lu';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import type { FiscalRequest, ModeloFiscal } from './FiscalBalcao';

const statusLabel: Record<string, string> = {
  pronto: 'Na fila', enviando: 'Enviando', pendente: 'Aguardando autorização', autorizada: 'Autorizada', emitida: 'Autorizada',
  falhou: 'Revise os dados', rejeitada: 'Rejeitada', incerto: 'Envio a confirmar', cancelada: 'Cancelada', denegada: 'Denegada', falha_emissor: 'Falha no emissor', erro: 'Erro',
};
const modelos: Record<string, string> = { nfse: 'NFS-e', nfe: 'NF-e', nfce: 'NFC-e' };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
type Operacao = { id: string; modelo: ModeloFiscal; centavos: number; estado: string; ambiente: string; notaId?: string;
  referenciaVenda?: string; motivo?: string; atualizadoEm: number };
type Documento = { id: string; valor?: string | null; numero?: number | string | null; status: string; criado_em?: string; competencia?: string | null };
type NotaServico = { nota_id: number | string; nfse_numero?: string | null; valor?: string | null; status: string; competencia?: string | null; competencia_fiscal?: string | null };
const PAGE_SIZE = 20;

export function FiscalAcompanhamento({ request }: { request: FiscalRequest }) {
  const [tab, setTab] = useState<'pedidos' | ModeloFiscal>('pedidos');
  const [ambiente, setAmbiente] = useState('producao');
  const [busca, setBusca] = useState('');
  const [situacao, setSituacao] = useState('');
  const [page, setPage] = useState<number[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [recarregar, setRecarregar] = useState(0);
  const [operacoes, setOperacoes] = useState<Operacao[]>([]);
  const [documentos, setDocumentos] = useState<Documento[]>([]);
  const [erro, setErro] = useState('');
  const [loading, setLoading] = useState(true);
  const [acao, setAcao] = useState('');
  const antes = page.at(-1);
  useEffect(() => {
    let live = true;
    const path = tab === 'pedidos' ? 'emissao/pedidos' : tab === 'nfse' ? 'notas' : `emissao/documentos/${tab}`;
    const offset = antes ?? 0;
    const query = new URLSearchParams(tab === 'nfse' ? { ambiente, offset: String(offset) } : {
      ...(tab === 'pedidos' ? {} : { ambiente }), ...(antes ? { antes: String(antes) } : {}),
    });
    const consultar = async (manual: boolean) => {
      if (manual) { setLoading(true); setErro(''); setOperacoes([]); setDocumentos([]); }
      try {
        const r = await (await request(`${path}${query.size ? `?${query}` : ''}`)).json();
        if (!live) return;
        if (tab === 'nfse') {
          const notas: NotaServico[] = Array.isArray(r.notas) ? r.notas : [];
          setDocumentos(notas.map(nota => ({ id: String(nota.nota_id), numero: nota.nfse_numero, valor: nota.valor,
            status: nota.status, competencia: nota.competencia_fiscal || nota.competencia })));
          const seguinte = offset + notas.length;
          const temMais = typeof r.total === 'number' ? seguinte < r.total : notas.length === PAGE_SIZE;
          setNext(notas.length && temMais ? seguinte : null);
          return;
        }
        if (tab === 'pedidos') setOperacoes(r.operacoes || []);
        else setDocumentos(r.documentos || []);
        setNext(r.proximo || null);
      } catch (e) { if (live && manual) setErro(e instanceof Error ? e.message : 'Consulta indisponível.'); }
      finally { if (live && manual) setLoading(false); }
    };
    void consultar(true);
    const timer = tab === 'pedidos' ? setInterval(() => void consultar(false), 10000) : undefined;
    return () => { live = false; clearInterval(timer); };
  }, [tab, request, recarregar, antes, ambiente]);

  async function baixar(m: ModeloFiscal, id: string, formato: 'xml' | 'pdf') {
    setAcao(id); setErro('');
    try {
      const path = m === 'nfse' ? `notas/${id}/${formato === 'pdf' ? 'danfse' : 'xml'}` : `emissao/documentos/${m}/${id}/${formato}`;
      const blob = await (await request(path)).blob();
      const url = URL.createObjectURL(blob), a = document.createElement('a');
      a.download = `${m}-${id}.${formato}`; a.href = url; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setErro(e instanceof Error ? e.message : 'Documento indisponível.'); }
    finally { setAcao(''); }
  }
  async function verificar(id: string) {
    setAcao(id); setErro('');
    try {
      const r = await request(`emissao/pedidos/${id}/verificar`, { method: 'POST' });
      const atualizado = await r.json();
      setOperacoes(all => all.map(p => p.id === id ? atualizado : p));
    } catch (e) { setErro(e instanceof Error ? e.message : 'Verificação indisponível.'); }
    finally { setAcao(''); }
  }
  const docs = (m: ModeloFiscal, id: string) => <div className="fiscal-docs">{(['pdf','xml'] as const).map(f =>
    <button key={f} type="button" disabled={!!acao} onClick={() => void baixar(m, id, f)}>{f === 'pdf' ? <FaDownload aria-hidden="true" /> : <LuFileJson aria-hidden="true" />} {f.toUpperCase()}</button>)}</div>;
  const state = (s: string) => <span className={`fiscal-badge fiscal-badge--${s === 'autorizada' ? 'emitida' : s}`}>{statusLabel[s] || s}</span>;
  const visiveis = operacoes.filter(p => (!situacao || p.estado === situacao) && (!busca || `${p.referenciaVenda || ''} ${p.notaId || ''}`.toLowerCase().includes(busca.trim().toLowerCase())));
  return <article className="fiscal-box fiscal-history fiscal-tracking" aria-labelledby="fiscal-tracking-title">
    <FiscalHeading icon={LuFileCheck2} id="fiscal-tracking-title" title="Retorno das emissões"
      detail="Confira a autorização e baixe os documentos. A fila de emissão manual se atualiza automaticamente."
      actions={<button type="button" onClick={() => setRecarregar(r => r + 1)} disabled={loading}><FaSyncAlt aria-hidden="true" /> Atualizar</button>} />
    <div className="fiscal-tabs fiscal-document-tabs" role="group" aria-label="Tipo de consulta">
      {([['pedidos', 'Emissões do painel', LuListChecks], ['nfce', 'NFC-e · consumidor', LuReceiptText], ['nfe', 'NF-e · completa', LuFiles], ['nfse', 'NFS-e · serviço', LuTrees]] as const).map(([id, label, Icon]) =>
        <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setPage([]); }}><Icon aria-hidden="true" /> {label}</button>)}
    </div>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {tab === 'pedidos' ? <div className="fiscal-filters">
      <label><span><LuSearch aria-hidden="true" /> Referência da venda</span><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Pedido ou nota" /></label>
      <label><span><LuSlidersHorizontal aria-hidden="true" /> Situação</span><select value={situacao} onChange={e => setSituacao(e.target.value)}><option value="">Todas da página</option>{Object.entries(statusLabel).filter(([key]) => key !== 'emitida' && key !== 'erro').map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    </div> : <div className="fiscal-filters"><label>Ambiente<select value={ambiente} onChange={e => { setAmbiente(e.target.value); setPage([]); }}>
      <option value="producao">Produção</option><option value="homologacao">Homologação</option></select></label></div>}
    {loading ? <p role="status">Consultando…</p> : tab === 'pedidos' ? (
      visiveis.length ? <div className="fiscal-operation-list">{visiveis.map(p => <section key={p.id} className="fiscal-operation">
        <div className="fiscal-row-title"><FiscalIcon icon={LuReceiptText} tone="blue" /><div><strong>{p.referenciaVenda || 'Emissão de teste'} · {modelos[p.modelo] || 'Nota'}</strong>
          <small>{p.ambiente === 'producao' ? 'Produção' : 'Homologação'} · {new Date(p.atualizadoEm).toLocaleString('pt-BR')} {p.notaId ? `· Documento ${p.notaId}` : ''}</small>
          {p.motivo && <p>{p.motivo}</p>}
          {['falhou', 'rejeitada'].includes(p.estado) && p.referenciaVenda && <small>Corrija os dados e use a mesma referência em Nova nota de balcão.</small>}</div></div>
        <div><strong>{money(p.centavos / 100)}</strong>{state(p.estado)}</div>
        <div className="fiscal-docs">{p.notaId && p.modelo && ['autorizada','cancelada'].includes(p.estado) && docs(p.modelo, p.notaId)}
          {(p.notaId || p.estado === 'incerto') && <button type="button" disabled={!!acao} onClick={() => void verificar(p.id)}><FaSyncAlt /> Verificar</button>}
        </div>
      </section>)}</div> : <div className="fiscal-empty"><FaFileAlt /><h3>Nenhuma emissão nesta consulta</h3><p>As notas enviadas pelo painel aparecem aqui.</p></div>
    ) : (
      documentos.length ? <div className="fiscal-operation-list">{documentos.map(p => <section key={p.id} className="fiscal-operation">
        <div className="fiscal-row-title"><FiscalIcon icon={tab === 'nfse' ? LuTrees : LuFiles} tone="blue" /><div><strong>{modelos[tab]} {p.numero || ''}</strong><small>{p.competencia ? `Competência ${p.competencia}` : p.criado_em ? new Date(p.criado_em).toLocaleString('pt-BR') : `Documento ${p.id}`}</small></div></div>
        <div>{p.valor && <strong>{money(Number(p.valor.replace(',', '.')))}</strong>}{state(p.status)}</div>
        {['autorizada','emitida','cancelada'].includes(p.status) && docs(tab, p.id)}
      </section>)}</div> : <div className="fiscal-empty"><FaFileAlt /><h3>Nenhum documento encontrado</h3><p>Confira o ambiente selecionado.</p></div>
    )}
    {(!loading && (page.length > 0 || next)) && <div className="fiscal-pagination">
      <button type="button" disabled={!page.length} onClick={() => setPage(p => p.slice(0, -1))}>Anterior</button>
      <span>Página {page.length + 1}</span>
      <button type="button" disabled={!next} onClick={() => next && setPage(p => [...p, next])}>Próxima</button>
    </div>}
  </article>;
}
