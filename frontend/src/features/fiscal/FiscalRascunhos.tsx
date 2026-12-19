import { useEffect, useState } from 'react';
import { FaArrowRight, FaFileAlt, FaPlus, FaTrashAlt } from 'react-icons/fa';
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
    <div className="fiscal-box-heading"><div><h2 id="fiscal-drafts-title">Vendas salvas para continuar</h2><p>A equipe fiscal pode retomar um rascunho. Preencha os dados do cliente e do comprovante ao concluir a nota.</p></div>
      <button type="button" className="fiscal-primary" onClick={onNew}><FaPlus aria-hidden="true" /> Nova nota</button></div>
    <div className="fiscal-draft-tools"><label>Tipo de venda<select value={filter} onChange={event => setFilter(event.target.value)}><option value="">Todos os tipos</option>{fiscalProfiles.map(profile => <option key={profile.id} value={profile.id}>{profile.title}</option>)}</select></label>
      <button type="button" onClick={() => { setError(''); setReload(value => value + 1); }}>Atualizar</button></div>
    {error && <p className="fiscal-alert" role="alert">{error}</p>}
    {items === null && !error && <p role="status">Carregando rascunhos…</p>}
    {items !== null && (shown.length ? <div className="fiscal-operation-list">{shown.map(item => <article key={item.id} className="fiscal-operation fiscal-draft-row">
      <div><strong>{fiscalProfiles.find(profile => profile.id === item.perfil)?.title || item.perfil}</strong><small>{item.referenciaVenda || 'Sem referência'} · {item.modelo.toUpperCase()}</small><small>Salvo em {date.format(item.atualizadoEm)}</small></div>
      <div><strong>{money.format(item.centavos / 100)}</strong><small>{item.ambiente === 'producao' ? 'Produção' : 'Homologação'}</small></div>
      <div className="fiscal-draft-actions">{confirm === item.id ? <><button type="button" disabled={!!busy} onClick={() => void remove(item)}>Excluir rascunho</button><button type="button" disabled={!!busy} onClick={() => setConfirm('')}>Cancelar</button></> : <>
        <button type="button" disabled={!!busy} onClick={() => void open(item.id)}>Retomar <FaArrowRight aria-hidden="true" /></button><button type="button" disabled={!!busy} aria-label="Excluir rascunho" onClick={() => setConfirm(item.id)}><FaTrashAlt aria-hidden="true" /></button>
      </>}</div>
    </article>)}</div> : <div className="fiscal-empty"><FaFileAlt aria-hidden="true" /><h3>Nenhum rascunho nesta seleção</h3><p>Use Salvar rascunho durante a emissão para continuar depois.</p></div>)}
  </section>;
}
