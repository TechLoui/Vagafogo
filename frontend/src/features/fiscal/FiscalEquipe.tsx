import { useEffect, useState, type FormEvent } from 'react';
import { FaUserPlus } from 'react-icons/fa';
import { LuKeyRound, LuShieldCheck, LuUserRound, LuUserRoundPlus, LuUsersRound } from 'react-icons/lu';
import type { FiscalRequest } from './FiscalBalcao';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';

type TeamRole = 'admin_fiscal' | 'contador';
type Access = { uid: string; email: string; ativo: boolean; role: TeamRole };
const label = { admin_fiscal: 'Administrador fiscal', contador: 'Contador' };

export function FiscalEquipe({ request, canManageAdmins }: { request: FiscalRequest; canManageAdmins: boolean }) {
  const [items, setItems] = useState<Access[] | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState('');
  const [change, setChange] = useState<{ uid: string; role: TeamRole }>();
  const [role, setRole] = useState<TeamRole>('contador');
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
      const response = await request('acessos', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, senha: password || undefined, role }) });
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
  async function saveRole(uid: string, nextRole: TeamRole) {
    setBusy(true); setError(''); setNotice('');
    try {
      await request(`acessos/${uid}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: nextRole }) });
      setItems(previous => previous?.map(item => item.uid === uid ? { ...item, role: nextRole } : item) ?? null);
      setNotice(`Perfil atualizado para ${label[nextRole]}.`);
      setChange(undefined);
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <>
    <section className="fiscal-box fiscal-rule-box" aria-labelledby="fiscal-access-title">
      <FiscalHeading icon={LuUserRoundPlus} id="fiscal-access-title" title="Conceder acesso fiscal"
        detail="Informe o e-mail da pessoa. Para vincular uma conta existente, deixe em branco o campo de senha da conta nova." />
      <div className="fiscal-role-grid" aria-label="Permissões de cada perfil">
        <div className="fiscal-control-panel fiscal-row-title"><FiscalIcon icon={LuUserRound} tone="sand" /><div><strong>Contador</strong><p>Consulta documentos, revisa regras e prepara rascunhos.</p></div></div>
        <div className="fiscal-control-panel fiscal-row-title"><FiscalIcon icon={LuShieldCheck} /><div><strong>Administrador fiscal</strong><p>Também emite notas oficiais e gerencia acessos de contadores.</p></div></div>
      </div>
      <form onSubmit={grant} className="fiscal-form-grid" aria-busy={busy}>
        <label>E-mail da conta<input required type="email" autoComplete="off" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
        <label>Senha da conta nova<input type="password" minLength={8} maxLength={128} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} /></label>
        {canManageAdmins && <label>Perfil fiscal<select value={role} onChange={event => setRole(event.target.value as TeamRole)}><option value="contador">Contador</option><option value="admin_fiscal">Administrador fiscal</option></select></label>}
        <button type="submit" className="fiscal-primary" disabled={busy}><FaUserPlus aria-hidden="true" /> Conceder acesso fiscal</button>
      </form>
      {notice && <p role="status" className="fiscal-success">{notice}</p>}
      {error && <p role="alert" className="fiscal-alert">{error}</p>}
    </section>
    <section className="fiscal-box" aria-labelledby="fiscal-accounts-title">
      <FiscalHeading icon={LuUsersRound} tone="blue" id="fiscal-accounts-title" title="Contas da equipe fiscal"
        detail="Consulte os perfis e a situação das contas. As ações disponíveis dependem da sua permissão." />
      {items === null && !error && <p role="status">Consultando acessos…</p>}
      {items?.length === 0 && <p>Nenhuma conta fiscal cadastrada.</p>}
      <div className="fiscal-operation-list">{items?.map(item => <article key={item.uid} aria-label={item.email} className="fiscal-operation fiscal-draft-row">
        <div className="fiscal-row-title"><FiscalIcon icon={item.role === 'admin_fiscal' ? LuShieldCheck : LuKeyRound} /><div><strong>{item.email}</strong><small>{label[item.role]}</small></div></div>
        <div><span className={`fiscal-badge ${item.ativo ? 'fiscal-badge--ok' : 'fiscal-badge--cancelada'}`}>{item.ativo ? 'Ativo' : 'Revogado'}</span></div>
        {item.ativo && (canManageAdmins || item.role === 'contador') && <div className="fiscal-draft-actions">{confirm === item.uid ? <>
          <button type="button" onClick={() => void revoke(item.uid)} disabled={busy}>Confirmar revogação</button>
          <button type="button" onClick={() => setConfirm('')} disabled={busy}>Cancelar</button>
        </> : change?.uid === item.uid ? <>
          <label>Novo perfil<select value={change.role} onChange={event => setChange({ uid: item.uid, role: event.target.value as TeamRole })}><option value="contador">Contador</option><option value="admin_fiscal">Administrador fiscal</option></select></label>
          <button type="button" onClick={() => void saveRole(item.uid, change.role)} disabled={busy || change.role === item.role}>Confirmar perfil</button>
          <button type="button" onClick={() => setChange(undefined)} disabled={busy}>Cancelar</button>
        </> : <>
          {canManageAdmins && <button type="button" onClick={() => { setConfirm(''); setChange({ uid: item.uid, role: item.role }); }} disabled={busy}>Alterar perfil</button>}
          <button type="button" onClick={() => { setChange(undefined); setConfirm(item.uid); }} disabled={busy}>Revogar acesso</button>
        </>}</div>}
      </article>)}</div>
    </section>
  </>;
}
