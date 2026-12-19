import { useEffect, useRef, useState, type ReactNode } from 'react';
import { FaArrowLeft, FaArrowRight, FaFileInvoice, FaHistory, FaHome, FaLifeRing, FaListAlt, FaLock, FaPen, FaSignOutAlt, FaSlidersH, FaSyncAlt, FaUsers } from 'react-icons/fa';
import logo from '../../assets/home-icons/vagafogo-horizontal-black-v1.png';
import hero from '../../assets/hero/hero-2-800.webp';
import { fiscalProfiles, type FiscalProfile } from './fiscalProfiles';

const pages = [
  { id: 'resumo', label: 'Visão geral', icon: FaHome },
  { id: 'balcao', label: 'Emissão manual', icon: FaFileInvoice },
  { id: 'rascunhos', label: 'Rascunhos', icon: FaPen },
  { id: 'acompanhamento', label: 'Acompanhamento', icon: FaListAlt },
  { id: 'historico', label: 'Histórico de serviços', icon: FaHistory },
  { id: 'configuracao', label: 'Configuração fiscal', icon: FaSlidersH },
  { id: 'ajuda', label: 'Rotina e ajuda', icon: FaLifeRing },
  { id: 'acessos', label: 'Acessos da equipe', icon: FaUsers },
] as const;

export type FiscalSection = (typeof pages)[number]['id'];

type PortalProps = {
  section: FiscalSection;
  children: ReactNode;
  pending: number;
  loading: boolean;
  role: 'admin' | 'contador';
  expanded: boolean;
  onSection: (section: FiscalSection) => void;
  onRefresh: () => void;
  onNewSale: (profile?: FiscalProfile) => void;
  onSignOut?: () => Promise<void>;
};

export function FiscalPortalLayout({ section, children, pending, loading, role, expanded, onSection, onRefresh, onNewSale, onSignOut }: PortalProps) {
  const activePage = pages.find(page => page.id === section);
  const visiblePages = pages.filter(page => (page.id !== 'acessos' || (expanded && role === 'admin')) && (page.id !== 'rascunhos' || expanded));
  const main = useRef<HTMLElement>(null);
  const previousSection = useRef(section);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  useEffect(() => {
    if (section !== previousSection.current && main.current) {
      main.current.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    previousSection.current = section;
  }, [section]);
  async function leave() {
    setSigningOut(true); setSignOutError('');
    try { await onSignOut?.(); }
    catch { setSignOutError('Não foi possível sair da conta. Tente novamente.'); }
    finally { setSigningOut(false); }
  }

  return (
    <div className="fiscal-portal fiscal">
      <a className="fiscal-portal-skip" href="#conteudo-fiscal">Ir para o conteúdo</a>
      <header className="fiscal-portal-header">
        <div className="fiscal-portal-header-inner">
          <button type="button" className="fiscal-portal-brand" onClick={() => onSection('resumo')} aria-label="Vagafogo, visão geral fiscal">
            <img src={logo} alt="Vagafogo" />
            <span>Gestão fiscal</span>
          </button>
          <div className="fiscal-portal-header-links">
            <span className="fiscal-portal-private"><FaLock aria-hidden="true" /> {role === 'contador' ? 'Conta fiscal' : 'Área da equipe'}</span>
            {role === 'admin' && <a href="/admin"><FaArrowLeft aria-hidden="true" /> Administração</a>}
            {onSignOut && <button type="button" disabled={signingOut} onClick={() => void leave()}><FaSignOutAlt aria-hidden="true" /> Sair</button>}
          </div>
        </div>
      </header>
      <div className="fiscal-portal-layout">
        <nav className="fiscal-portal-nav" aria-label="Seções do painel fiscal">
          {visiblePages.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => onSection(id)}>
              <Icon aria-hidden="true" />
              <span>{label}</span>
              {id === 'configuracao' && pending > 0 && <small aria-label={`${pending} pendências`}>{pending}</small>}
            </button>
          ))}
        </nav>
        <main className="fiscal-portal-main" id="conteudo-fiscal" tabIndex={-1} ref={main}>
          {signOutError && <p role="alert" className="fiscal-alert">{signOutError}</p>}
          {section === 'resumo' ? <>
            <div className="fiscal-portal-hero">
              <img className="fiscal-portal-hero-photo" src={hero} alt="" fetchPriority="high" />
              <div className="fiscal-portal-hero-body">
                <h1>Notas fiscais</h1>
                <p>Emita notas de balcão, acompanhe as autorizações e baixe seus documentos.</p>
                <button type="button" className="fiscal-primary" onClick={() => onNewSale()}>Nova nota de balcão <FaArrowRight aria-hidden="true" /></button>
              </div>
            </div>
            <section className="fiscal-portal-sales" aria-labelledby="fiscal-tipo-venda">
              <h2 id="fiscal-tipo-venda">O que você vendeu?</h2>
              <div className="fiscal-portal-sales-grid">
                {fiscalProfiles.map(({ id, title, description, icon, photo }) => (
                  <button key={id} type="button" className="fiscal-portal-sale" onClick={() => onNewSale(id)}>
                    <img className="fiscal-portal-sale-photo" src={photo} alt="" decoding="async" />
                    <span className="fiscal-portal-sale-body">
                      <img src={icon} className="fiscal-portal-sale-icon" alt="" width="54" height="54" />
                      <span><strong>{title}</strong><small>{description}</small></span>
                      <FaArrowRight aria-hidden="true" />
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </> : (
            <header className="fiscal-portal-page-heading">
              <h1>{activePage?.label}</h1>
              {(section === 'historico' || section === 'configuracao') && (
                <button type="button" onClick={onRefresh} disabled={loading}><FaSyncAlt className={loading ? 'fiscal-spin' : ''} aria-hidden="true" /> Atualizar</button>
              )}
            </header>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
