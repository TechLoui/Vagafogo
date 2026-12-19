import { useEffect, useState } from 'react';
import { Navigate, useSearchParams } from 'react-router-dom';
import { useAuthState } from 'react-firebase-hooks/auth';
import { signOut } from 'firebase/auth';
import { auth } from '../../../firebase';
import { AffiliateAccountChoice } from '../affiliates/AffiliateAccountChoice';
import '../affiliates/Affiliate.css';
import AdminFiscal from './AdminFiscal';
import { FiscalApiError, requestFiscal, type FiscalRole } from './fiscalApi';
import { FISCAL_LOGIN_PATH } from './fiscalNavigation';
import { accessArt } from './fiscalArtwork';
import './fiscalLogin.css';

export function FiscalAccess() {
  const [user, loading] = useAuthState(auth);
  const [params] = useSearchParams();
  const [checkedUid, setCheckedUid] = useState('');
  const [permission, setPermission] = useState<{ role: FiscalRole; expanded: boolean } | null>(null);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  const uid = user?.uid;

  useEffect(() => {
    if (!uid) return;
    let active = true;
    setCheckedUid('');
    void (async () => {
      try {
        const result = await requestFiscal('acesso').then(r => r.json()).catch(async error => {
          if (!(error instanceof FiscalApiError) || error.status !== 404) throw error;
          await requestFiscal('status');
          return { uid, role: 'admin', expanded: false };
        });
        if (result.uid !== uid || !['admin', 'admin_fiscal', 'contador'].includes(result.role)) throw new Error('A sessão não corresponde à conta do painel fiscal.');
        if (active) setPermission({ role: result.role, expanded: result.expanded !== false });
      } catch (error) {
        if (active) {
          setPermission(null);
          setMessage(error instanceof FiscalApiError && error.status === 403 ? 'Entre com uma conta autorizada para a área fiscal da Vagafogo.' : 'Não foi possível verificar o acesso fiscal.');
        }
      } finally { if (active) setCheckedUid(uid); }
    })();
    return () => { active = false; };
  }, [uid, attempt]);

  if (loading || (uid && uid !== checkedUid)) return <main className="aff-access-state" role="status">Verificando seu acesso fiscal…</main>;
  if (!user) return <Navigate to={params.get('secao') === 'manual' ? `${FISCAL_LOGIN_PATH}?secao=manual` : FISCAL_LOGIN_PATH} replace />;
  if (!permission) return <main className="aff-access-state fiscal-access-state">
    <img src={accessArt} alt="" width="66" height="66" />
    <h1>Acesso fiscal restrito</h1><p role="alert">{message}</p>
    <AffiliateAccountChoice email={user.email} onRetry={() => setAttempt(value => value + 1)} />
  </main>;
  return <AdminFiscal key={uid} role={permission.role} expanded={permission.expanded} onSignOut={() => signOut(auth)} />;
}
