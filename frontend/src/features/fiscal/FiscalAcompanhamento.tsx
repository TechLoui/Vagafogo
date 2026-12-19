import { useEffect, useState } from 'react';
import { FaDownload, FaFileAlt, FaSyncAlt } from 'react-icons/fa';
import { LuFileCheck2, LuFileJson, LuFiles, LuListChecks, LuReceiptText, LuSearch, LuSlidersHorizontal } from 'react-icons/lu';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import type { FiscalRequest, ModeloFiscal } from './FiscalBalcao';

const statusLabel: Record<string, string> = {
  pronto: 'Na fila', enviando: 'Enviando', pendente: 'Aguardando autorização', autorizada: 'Autorizada', emitida: 'Autorizada',
  falhou: 'Revise os dados', rejeitada: 'Rejeitada', incerto: 'Envio a confirmar', cancelada: 'Cancelada', denegada: 'Denegada', falha_emissor: 'Falha no emissor',
};
const modelos: Record<string, string> = { nfse: 'NFS-e', nfe: 'NF-e', nfce: 'NFC-e' };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
type Operacao = { id: string; modelo: ModeloFiscal; centavos: number; estado: string; ambiente: string; notaId?: string;
  referenciaVenda?: string; motivo?: string; atualizadoEm: number };
type Documento = { id: string; valor?: string; numero?: number; status: string; criado_em?: string };

export function FiscalAcompanhamento({ request }: { request: FiscalRequest }) {
  const [tab, setTab] = useState<'pedidos' | 'nfe' | 'nfce'>('pedidos');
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
    const path = tab === 'pedidos' ? 'emissao/pedidos' : `emissao/documentos/${tab}`;
    const query = new URLSearchParams({ ...(tab === 'pedidos' ? {} : { ambiente }), ...(antes ? { antes: String(antes) } : {}) });
    const consultar = async (manual: boolean) => {
      if (manual) { setLoading(true); setErro(''); setOperacoes([]); setDocumentos([]); }
      try {
        const r = await (await request(`${path}?${query}`)).json();
        if (!live) return;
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
      {([['pedidos', 'Emissões do painel', LuListChecks], ['nfce', 'NFC-e · consumidor', LuReceiptText], ['nfe', 'NF-e · completa', LuFiles]] as const).map(([id, label, Icon]) =>
        <button key={id} type="button" aria-pressed={tab === id} onClick={() => { setTab(id); setPage([]); }}><Icon aria-hidden="true" /> {label}</button>)}
    </div>
    {erro && <p className="fiscal-alert" role="alert">{erro}</p>}
    {tab === 'pedidos' ? <div className="fiscal-filters">
      <label><span><LuSearch aria-hidden="true" /> Referência da venda</span><input type="search" value={busca} onChange={e => setBusca(e.target.value)} placeholder="Pedido ou nota" /></label>
      <label><span><LuSlidersHorizontal aria-hidden="true" /> Situação</span><select value={situacao} onChange={e => setSituacao(e.target.value)}><option value="">Todas da página</option>{Object.entries(statusLabel).filter(([key]) => key !== 'emitida').map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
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
        <div className="fiscal-row-title"><FiscalIcon icon={LuFiles} tone="blue" /><div><strong>{modelos[tab]} {p.numero || ''}</strong><small>{p.criado_em ? new Date(p.criado_em).toLocaleString('pt-BR') : p.id}</small></div></div>
        <div>{p.valor && <strong>{money(Number(p.valor.replace(',', '.')))}</strong>}{state(p.status)}</div>
        {['autorizada','cancelada'].includes(p.status) && docs(tab, p.id)}
      </section>)}</div> : <div className="fiscal-empty"><FaFileAlt /><h3>Nenhum documento encontrado</h3><p>Confira o ambiente selecionado.</p></div>
    )}
    {(!loading && (page.length > 0 || next)) && <div className="fiscal-pagination">
      <button type="button" disabled={!page.length} onClick={() => setPage(p => p.slice(0, -1))}>Anterior</button>
      <span>Página {page.length + 1}</span>
      <button type="button" disabled={!next} onClick={() => next && setPage(p => [...p, next])}>Próxima</button>
    </div>}
  </article>;
}
