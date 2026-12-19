import { useEffect, useState, type FormEvent } from 'react';
import { FaUserPlus } from 'react-icons/fa';
import type { FiscalRequest } from './FiscalBalcao';

type Access = { uid: string; email: string; ativo: boolean };

export function FiscalEquipe({ request }: { request: FiscalRequest }) {
  const [items, setItems] = useState<Access[] | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void request('acessos').then(r => r.json()).then(result => { if (active) setItems(result.acessos); }).catch(error => {
      if (active) setError(error.message);
    });
    return () => { active = false; };
  }, [request]);

  async function grant(event: FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setNotice('');
    try {
      const response = await request('acessos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: password || undefined }) });
      const access = await response.json() as Access & { criado: boolean; verificacaoPendente: boolean };
      setItems(previous => [...(previous ?? []).filter(item => item.uid !== access.uid), access]);
      setEmail(''); setPassword('');
      setNotice(access.verificacaoPendente ? 'Acesso concedido. A conta existente ainda precisa verificar o e-mail.' : 'Acesso fiscal concedido. A conta já pode entrar pelo painel fiscal.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function revoke(uid: string) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(`acessos/${uid}`, { method: 'DELETE' });
      setItems(previous => previous?.map(item => item.uid === uid ? { ...item, ativo: false } : item) ?? null);
      setNotice('Acesso fiscal revogado.');
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); setConfirm(''); }
  }
  return <>
    <section className="fiscal-box fiscal-rule-box" aria-labelledby="fiscal-access-title">
      <h2 id="fiscal-access-title">Conceder acesso ao contador</h2>
      <p>O contador pode consultar notas, baixar documentos, atualizar regras e preparar rascunhos. A confirmação de notas oficiais é feita por um administrador.</p>
      <form onSubmit={grant} className="fiscal-form-grid" aria-busy={busy}>
        <label>E-mail da conta<input required type="email" autoComplete="off" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label>Senha inicial, para conta nova<input type="password" minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
        <button type="submit" className="fiscal-primary" disabled={busy}><FaUserPlus aria-hidden="true" /> Conceder acesso fiscal</button>
      </form>
      {notice && <p role="status" className="fiscal-success">{notice}</p>}
      {error && <p role="alert" className="fiscal-alert">{error}</p>}
    </section>
    <section className="fiscal-box" aria-labelledby="fiscal-accounts-title">
      <h2 id="fiscal-accounts-title">Contas da equipe fiscal</h2>
      {items === null && !error && <p role="status">Consultando acessos…</p>}
      {items?.length === 0 && <p>Nenhuma conta fiscal cadastrada.</p>}
      <div className="fiscal-operation-list">{items?.map(item => <article key={item.uid} className="fiscal-operation fiscal-draft-row">
        <div><strong>{item.email}</strong><small>Contador</small></div><div><small>{item.ativo ? 'Ativo' : 'Revogado'}</small></div>
        {item.ativo && <div className="fiscal-draft-actions">{confirm === item.uid ? <>
          <button type="button" onClick={() => void revoke(item.uid)} disabled={busy}>Confirmar revogação</button>
          <button type="button" onClick={() => setConfirm('')} disabled={busy}>Cancelar</button>
        </> : <button type="button" onClick={() => setConfirm(item.uid)} disabled={busy}>Revogar acesso</button>}</div>}
      </article>)}</div>
    </section>
  </>;
}
