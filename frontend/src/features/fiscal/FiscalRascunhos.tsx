import { useEffect, useState } from 'react';
import { FaArrowRight, FaFileAlt, FaPlus, FaTrashAlt } from 'react-icons/fa';
import { LuFolderOpen, LuRefreshCw, LuSlidersHorizontal } from 'react-icons/lu';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import type { FiscalRequest, ModeloFiscal, Linha } from './FiscalBalcao';
import { fiscalProfiles, type FiscalProfile } from './fiscalProfiles';

export type DraftData = {
  perfil: FiscalProfile; modelo: ModeloFiscal; ambiente: 'producao' | 'homologacao';
  linhas: (Omit<Linha, 'id' | 'perfil'> & Partial<Pick<Linha, 'perfil'>>)[]; descricao: string; valorServico: string;
  competencia: string; pagamento: string; referenciaVenda: string;
};
export type DraftLink = { id: string; versao: number };
export type Draft = DraftLink & { dados: DraftData };
type Entry = DraftLink & Pick<DraftData, 'perfil' | 'modelo' | 'ambiente' | 'referenciaVenda'> & { atualizadoEm: number; centavos: number };
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const date = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function FiscalRascunhos({ request, onOpen, onNew }: { request: FiscalRequest; onOpen: (draft: Draft) => void; onNew: () => void }) {
  const [items, setItems] = useState<Entry[] | null>(null);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let active = true;
    void request('rascunhos').then(r => r.json()).then(result => { if (active) setItems(result.rascunhos); }).catch(error => {
      if (active) setError(error.message);
    });
    return () => { active = false; };
  }, [request, reload]);

  async function open(id: string) {
    setBusy(id); setError('');
    try { onOpen(await (await request(`rascunhos/${id}`)).json()); }
    catch (error) { setError((error as Error).message); }
    finally { setBusy(''); }
  }
  async function remove(item: Entry) {
    setBusy(item.id); setError('');
    try {
      await request(`rascunhos/${item.id}?versao=${item.versao}`, { method: 'DELETE' });
      setItems(list => list?.filter(entry => entry.id !== item.id) ?? null);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(''); setConfirm(''); }
  }
  const shown = items?.filter(item => !filter || item.perfil === filter) ?? [];
  return <section className="fiscal-box fiscal-drafts" aria-labelledby="fiscal-drafts-title">
    <FiscalHeading icon={LuFolderOpen} id="fiscal-drafts-title" title="Vendas salvas para continuar"
      detail="A equipe pode retomar uma venda salva e preencher os dados do cliente e do comprovante ao concluir."
      actions={<button type="button" className="fiscal-primary" onClick={onNew}><FaPlus aria-hidden="true" /> Nova nota</button>} />
    <div className="fiscal-control-panel fiscal-draft-tools" role="group" aria-label="Filtros de rascunhos">
      <label><span><LuSlidersHorizontal aria-hidden="true" /> Tipo de venda</span><select value={filter} onChange={event => setFilter(event.target.value)}><option value="">Todos os tipos</option>{fiscalProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.title}</option>)}</select></label>
      <button type="button" onClick={() => { setError(''); setReload(value => value + 1); }}><LuRefreshCw aria-hidden="true" /> Atualizar</button></div>
    {error && <p className="fiscal-alert" role="alert">{error}</p>}
    {items === null && !error && <p role="status">Carregando rascunhos…</p>}
    {items !== null && (shown.length ? <><p className="fiscal-result-count" role="status">{shown.length} {shown.length === 1 ? 'rascunho encontrado' : 'rascunhos encontrados'}</p><div className="fiscal-operation-list">{shown.map(item => <article key={item.id} className="fiscal-operation fiscal-draft-row">
      <div className="fiscal-row-title"><FiscalIcon icon={LuFolderOpen} tone="sand" /><div><strong>{fiscalProfiles.find(profile => profile.id === item.perfil)?.title || item.perfil}</strong><small>{item.referenciaVenda || 'Sem referência'} · {item.modelo.toUpperCase()}</small><small>Salvo em {date.format(item.atualizadoEm)}</small></div></div>
      <div><strong>{money.format(item.centavos / 100)}</strong><small className="fiscal-tag" data-environment={item.ambiente}>{item.ambiente === 'producao' ? 'Produção' : 'Homologação'}</small></div>
      <div className="fiscal-draft-actions">{confirm === item.id ? <><button type="button" disabled={!!busy} onClick={() => void remove(item)}>Excluir rascunho</button><button type="button" disabled={!!busy} onClick={() => setConfirm('')}>Cancelar</button></> : <>
        <button type="button" disabled={!!busy} onClick={() => void open(item.id)}>Retomar <FaArrowRight aria-hidden="true" /></button><button type="button" disabled={!!busy} aria-label="Excluir rascunho" onClick={() => setConfirm(item.id)}><FaTrashAlt aria-hidden="true" /></button>
      </>}</div>
    </article>)}</div></> : <div className="fiscal-empty"><FaFileAlt aria-hidden="true" /><h3>Nenhum rascunho nesta seleção</h3><p>Use Salvar rascunho durante a emissão para continuar depois.</p></div>)}
  </section>;
}
