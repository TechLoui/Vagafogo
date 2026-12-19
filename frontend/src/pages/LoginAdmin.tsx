import { useRef, useState, type FormEvent } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { useAuthState } from 'react-firebase-hooks/auth';
import { FaArrowRight, FaEye, FaEyeSlash, FaLeaf, FaLock } from 'react-icons/fa';
import { auth } from '../../firebase';
import logo from '../assets/logo.jpg';
import heroImage from '../assets/hero/hero-1-800.webp';
import fiscalHero from '../assets/fiscal/banner-painel.webp';
import fiscalLogo from '../assets/home-icons/vagafogo-horizontal-black-v1.png';
import { accessArt } from '../features/fiscal/fiscalArtwork';
import { FiscalGlyph } from '../features/fiscal/FiscalGlyph';
import { FISCAL_PORTAL_PATH } from '../features/fiscal/fiscalNavigation';
import '../features/affiliates/Affiliate.css';
import '../features/fiscal/fiscalLogin.css';

export function LoginAdmin({ fiscal = false }: { fiscal?: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [user, authLoading] = useAuthState(auth);
  const submission = useRef(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const destination = fiscal ? `${FISCAL_PORTAL_PATH}${params.get('secao') === 'manual' ? '?secao=manual' : ''}` : '/admin';
  if (user && !authLoading) return <Navigate to={destination} replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submission.current) return;
    submission.current = true; setBusy(true); setError('');
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      navigate(destination, { replace: true });
    } catch {
      setError('Confira o e-mail e a senha e tente novamente.');
      passwordRef.current?.focus();
    } finally { submission.current = false; setBusy(false); }
  };

  return (
    <main className={`aff-auth-page aff-auth-page--login aff-auth-page--admin${fiscal ? ' fiscal-login' : ''}`} id="conteudo-principal" tabIndex={-1}>
      <div className="aff-auth-shell">
        <aside className="aff-auth-story" style={{ backgroundImage: `linear-gradient(180deg, ${fiscal ? '#18302225, #112d20ed' : '#33241722, #2d2112ed'}), url(${fiscal ? fiscalHero : heroImage})` }}>
          <span className="aff-eyebrow">{fiscal ? <><FiscalGlyph art="issue" /> Gestão fiscal</> : <><FaLeaf aria-hidden="true" /> Gestão Vagafogo</>}</span>
          <div>{fiscal ? <h2>Notas fiscais da Vagafogo</h2> : <><h2>Reservas em um só lugar.</h2><p>Agenda, atendimento e organização de cada visita.</p></>}</div>
        </aside>
        <section className="aff-auth-card" aria-labelledby="admin-login-title">
          {fiscal ? <>
            <a href="/" className="fiscal-login-brand"><img src={fiscalLogo} alt="Vagafogo" /></a>
            <div className="fiscal-login-heading"><img src={accessArt} alt="" /><h1 id="admin-login-title">Acesso fiscal</h1></div>
          </> : <>
            <a href="/" className="aff-brand"><img src={logo} alt="" /><span>Vagafogo<small>Painel administrativo</small></span></a>
            <h1 id="admin-login-title">Acesso administrativo</h1>
          </>}
          <p>{fiscal ? 'Entre com a conta autorizada para emitir e consultar notas.' : 'Entre para gerenciar as reservas.'}</p>
          <form className="aff-form" onSubmit={(event) => void submit(event)} aria-busy={busy || authLoading}>
            {error && <p className="aff-alert aff-alert--error" id="admin-login-error" role="alert">{error}</p>}
            <label>{fiscal ? 'E-mail' : 'E-mail do administrador'}<input type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} value={email} onChange={(event) => { setEmail(event.target.value); setError(''); }} aria-invalid={Boolean(error)} aria-describedby={error ? 'admin-login-error' : undefined} required /></label>
            <div className="aff-field"><label htmlFor="admin-password">Senha</label><div className="aff-password-field"><input id="admin-password" ref={passwordRef} type={visible ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => { setPassword(event.target.value); setError(''); }} aria-invalid={Boolean(error)} aria-describedby={error ? 'admin-login-error' : undefined} required /><button type="button" aria-label={visible ? 'Ocultar senha' : 'Mostrar senha'} aria-pressed={visible} onClick={() => setVisible((value) => !value)}>{fiscal ? (visible ? 'Ocultar' : 'Mostrar') : visible ? <FaEyeSlash aria-hidden="true" /> : <FaEye aria-hidden="true" />}</button></div></div>
            <button type="submit" className="aff-button" disabled={busy || authLoading}>{authLoading ? 'Verificando acesso…' : busy ? 'Entrando…' : <>Entrar no painel {fiscal ? '→' : <FaArrowRight aria-hidden="true" />}</>}</button>
          </form>
          <p className="aff-help">{fiscal ? <FiscalGlyph art="security" /> : <FaLock aria-hidden="true" />} Acesso restrito à equipe autorizada.</p>
        </section>
      </div>
    </main>
  );
}
