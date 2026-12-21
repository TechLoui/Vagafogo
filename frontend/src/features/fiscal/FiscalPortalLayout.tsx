import { FiscalGlyph } from './FiscalGlyph';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import logo from '../../assets/home-icons/vagafogo-horizontal-black-v1.png';
import hero from '../../assets/fiscal/banner-painel.webp';
import food from '../../assets/gallery-curated/paes-e-acompanhamentos-640.webp';
import counter from '../../assets/gallery-curated/queijos-e-sabores-640.webp';
import windowPhoto from '../../assets/gallery-curated/ambiente-e-janela-640.webp';
import forest from '../../assets/trilhaecologica/trilhaecologica-1.jpg';
import trailPhoto from '../../assets/trilhaecologica/trilhaecologica-2.jpg';
import coffee from '../../assets/gallery-curated/cafe-a-mesa-640.webp';
import leaves from '../../assets/gallery-curated/folhas-em-detalhe-640.webp';
import table from '../../assets/gallery-curated/mesa-junto-a-janela-640.webp';
import manualTable from '../../assets/gallery-curated/mesa-vista-do-alto-640.webp';
import productsArt from '../../assets/fiscal/acoes/catalogo.webp';
import { fiscalProfiles, type FiscalProfile } from './fiscalProfiles';
import { accessArt, cashierArt, draftArt, historyArt, managementArt, manualArt, manualIssueArt, operationArt, overviewArt, profileArt, queriesArt, reservationsArt, settingsArt, trackingArt } from './fiscalArtwork';
import type { FiscalRole } from './fiscalApi';

const pages = [
  { id: 'resumo', label: 'Visão geral', icon: overviewArt, photo: hero, description: 'Emita notas de balcão e acompanhe a situação fiscal da Vagafogo.' },
  { id: 'pdv', label: 'Caixa', icon: cashierArt, photo: counter, description: 'Monte a venda de balcão, receba e acompanhe as notas da compra.' },
  { id: 'produtos', label: 'Configuração do PDV', icon: productsArt, photo: table, description: 'Gerencie o catálogo, importe a planilha e teste o caixa.' },
  { id: 'balcao', label: 'Emissão manual', icon: manualIssueArt, photo: food, description: 'Prepare a nota em três etapas, dos itens à revisão.' },
  { id: 'rascunhos', label: 'Rascunhos', icon: draftArt, photo: windowPhoto, description: 'Retome uma venda salva ou deixe o preparo para outro membro da equipe.' },
  { id: 'acompanhamento', label: 'Acompanhamento', icon: trackingArt, photo: forest, description: 'Confira as autorizações, consulte rejeições e baixe PDF e XML.' },
  { id: 'reservas', label: 'Notas das reservas', icon: reservationsArt, photo: trailPhoto, description: 'Pagamento, emissão e documentos de cada reserva.' },
  { id: 'historico', label: 'Histórico de serviços', icon: historyArt, photo: coffee, description: 'Consulte as notas de serviço e exporte os resultados.' },
  { id: 'configuracao', label: 'Configuração fiscal', icon: settingsArt, photo: leaves, description: 'Confira o emitente, as regras fiscais e o catálogo do balcão.' },
  { id: 'ajuda', label: 'Manual fiscal', icon: manualArt, photo: manualTable, description: 'Consulte o passo a passo para o balcão e a contabilidade.' },
  { id: 'acessos', label: 'Acessos da equipe', icon: accessArt, photo: table, description: 'Gerencie as contas autorizadas a usar a área fiscal.' },
] as const;

export type FiscalSection = (typeof pages)[number]['id'];

const menuGroups: { id: string; label: string; icon: string; sections: FiscalSection[] }[] = [
  { id: 'operacao', label: 'Operação', icon: operationArt, sections: ['resumo', 'pdv', 'balcao', 'rascunhos'] },
  { id: 'consultas', label: 'Consultas', icon: queriesArt, sections: ['acompanhamento', 'reservas', 'historico'] },
  { id: 'gestao', label: 'Gestão e ajuda', icon: managementArt, sections: ['produtos', 'configuracao', 'acessos', 'ajuda'] },
];
const grupoDaSecao = (section: FiscalSection) => menuGroups.find(group => group.sections.includes(section))?.id;

type PortalProps = {
  section: FiscalSection;
  children: ReactNode;
  dashboard?: ReactNode;
  pending: number;
  loading: boolean;
  role: FiscalRole;
  expanded: boolean;
  onSection: (section: FiscalSection) => void;
  onRefresh: () => void;
  onNewSale: (profile?: FiscalProfile) => void;
  onSignOut?: () => Promise<void>;
};

export function FiscalPortalLayout({ section, children, dashboard, pending, loading, role, expanded, onSection, onRefresh, onNewSale, onSignOut }: PortalProps) {
  const activePage = pages.find(page => page.id === section) ?? pages[0];
  const visiblePages = pages.filter(page => (page.id !== 'acessos' || (expanded && role !== 'contador')) && (page.id !== 'rascunhos' || expanded)
    && (page.id !== 'pdv' || role !== 'contador'));
  const main = useRef<HTMLElement>(null);
  const profileMenu = useRef<HTMLDetailsElement>(null);
  const previousSection = useRef(section);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [grupoFixo, setGrupoFixo] = useState<string | undefined>(() => grupoDaSecao(section));
  const [grupoHover, setGrupoHover] = useState<string>();
  useEffect(() => {
    if (section !== previousSection.current) {
      setMenuOpen(false);
      setGrupoFixo(grupoDaSecao(section));
      setGrupoHover(undefined);
      if (main.current) {
        main.current.focus({ preventScroll: true });
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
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
    <div className="fiscal-portal fiscal" data-painel-fiscal={onSignOut ? 'true' : undefined}
      data-caixa-viewport={section === 'pdv' && !!onSignOut ? 'true' : undefined}
      onKeyDown={event => { if (event.key === 'Escape') { setMenuOpen(false); setGrupoHover(undefined); } }}>
      <a className="fiscal-portal-skip" href="#conteudo-fiscal">Ir para o conteúdo</a>
      <div className="fiscal-portal-layout">
        <div className="fiscal-portal-sidebar">
          <header className="fiscal-portal-header">
            <div className="fiscal-portal-header-inner">
              <button type="button" className="fiscal-portal-brand" onClick={() => onSection('resumo')} aria-label="Vagafogo, visão geral fiscal">
                <img src={logo} alt="Vagafogo" />
                <span>Painel fiscal</span>
              </button>
              <button type="button" className="fiscal-caixa-menu-trigger" aria-controls="fiscal-portal-nav" aria-expanded={menuOpen}
                onClick={() => setMenuOpen(open => !open)}>Seções <FiscalGlyph art="expand" /></button>
              <details className="fiscal-profile" ref={profileMenu} onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }} onKeyDown={event => {
                if (event.key === 'Escape' && event.currentTarget.open) {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary')?.focus();
                }
              }}>
                <summary aria-label="Menu do perfil fiscal">
                  <span className="fiscal-profile-avatar"><img src={profileArt} alt="" width="31" height="31" /></span>
                  <strong>{role === 'contador' ? 'Contabilidade' : role === 'admin_fiscal' ? 'Administrador fiscal' : 'Administrador'}</strong>
                  <FiscalGlyph art="expand" />
                </summary>
                <div className="fiscal-profile-dropdown">
                  {role === 'admin' && <a href="/admin"><FiscalGlyph art="back" /> Administração de reservas</a>}
                  <button type="button" onClick={() => { if (profileMenu.current) profileMenu.current.open = false; onSection('ajuda'); }}>Manual fiscal</button>
                  {onSignOut && <button type="button" disabled={signingOut} onClick={() => void leave()}><FiscalGlyph art="exit" /> {signingOut ? 'Saindo…' : 'Sair da conta'}</button>}
                </div>
              </details>
            </div>
          </header>
          <aside className="fiscal-portal-menu" data-aberto={menuOpen}>
            <button type="button" className="fiscal-menu-toggle" aria-controls="fiscal-portal-nav" aria-expanded={menuOpen} onClick={() => setMenuOpen(open => !open)}>
              <img src={activePage.icon} alt="" width="36" height="36" />
              <strong>{activePage.label}</strong><span>Seções</span><FiscalGlyph art="expand" />
            </button>
            <nav className="fiscal-portal-nav" id="fiscal-portal-nav" aria-label="Seções do painel fiscal" data-open={menuOpen}
              onPointerLeave={event => { if (event.pointerType === 'mouse') setGrupoHover(undefined); }}>
              {menuGroups.map(group => {
                const aberto = grupoFixo === group.id || grupoHover === group.id;
                const id = `fiscal-menu-${group.id}`;
                return <section className="fiscal-menu-group" key={group.id} aria-label={group.label} data-expandido={aberto}>
                  <button type="button" className="fiscal-menu-group-toggle" aria-expanded={aberto} aria-controls={id}
                    onPointerEnter={event => { if (event.pointerType === 'mouse') setGrupoHover(group.id); }}
                    onClick={() => { setGrupoFixo(fixo => fixo === group.id ? undefined : group.id); setGrupoHover(undefined); }}>
                    <img src={group.icon} alt="" width="28" height="28" /><span>{group.label}</span><FiscalGlyph art="expand" />
                  </button>
                  <div className="fiscal-submenu-dobra" id={id} aria-hidden={!aberto} inert={!aberto}>
                    <div className="fiscal-submenu">
                      {group.sections.map(sectionId => visiblePages.find(page => page.id === sectionId)).map(page => page && (
                        <button key={page.id} type="button" tabIndex={aberto ? undefined : -1} aria-current={section === page.id ? 'page' : undefined}
                          onClick={() => { setMenuOpen(false); onSection(page.id); }}>
                          <img src={page.icon} alt="" width="34" height="34" /><span>{page.label}</span>
                          {page.id === 'configuracao' && pending > 0 && <small aria-label={`${pending} ${pending === 1 ? 'pendência' : 'pendências'}`}>{pending}</small>}
                        </button>
                      ))}
                    </div>
                  </div>
                </section>;
              })}
            </nav>
          </aside>
        </div>
        <main className="fiscal-portal-main" id="conteudo-fiscal" tabIndex={-1} ref={main} onPointerDown={() => { if (menuOpen) setMenuOpen(false); }}>
          {signOutError && <p role="alert" className="fiscal-alert">{signOutError}</p>}
          {section === 'resumo' ? <>
            <div className="fiscal-portal-hero">
              <img className="fiscal-portal-hero-photo" src={hero} alt="" fetchPriority="high" />
              <div className="fiscal-portal-hero-body">
                <div className="fiscal-portal-hero-title">
                  <img src={activePage.icon} alt="" width="60" height="60" />
                  <h1>Notas fiscais</h1>
                </div>
                <p>{activePage.description}</p>
                <button type="button" className="fiscal-primary" onClick={() => role === 'contador' ? onNewSale() : onSection('pdv')}>
                  {role === 'contador' ? 'Nova nota de balcão' : 'Abrir caixa'} <FiscalGlyph art="forward" />
                </button>
              </div>
            </div>
            {dashboard}
            <section className="fiscal-portal-sales" aria-labelledby="fiscal-tipo-venda">
              <h2 id="fiscal-tipo-venda">O que você vendeu?</h2>
              <div className="fiscal-portal-sales-grid">
                {fiscalProfiles.map(({ id, title, description, icon, photo }) => (
                  <button key={id} type="button" className="fiscal-portal-sale" onClick={() => onNewSale(id)}>
                    <span className="fiscal-portal-sale-visual">
                      <img className="fiscal-portal-sale-photo" src={photo} alt="" decoding="async" />
                      <img src={icon} className="fiscal-portal-sale-icon" alt="" width="68" height="68" />
                    </span>
                    <span className="fiscal-portal-sale-body">
                      <span><strong>{title}</strong><small>{description}</small></span>
                      <FiscalGlyph art="forward" />
                    </span>
                  </button>
                ))}
              </div>
            </section>
          </> : section !== 'pdv' && (
            <header className="fiscal-portal-page-heading" data-section={section} key={section}>
              <img className="fiscal-page-heading-photo" src={activePage.photo} alt="" decoding="async" />
              <div className="fiscal-page-heading-title">
                <img src={activePage.icon} alt="" width="64" height="64" />
                <div><h1>{activePage.label}</h1><p>{activePage.description}</p></div>
              </div>
              {(section === 'historico' || section === 'configuracao') && (
                <button type="button" onClick={onRefresh} disabled={loading}><FiscalGlyph art="refresh" className={loading ? 'fiscal-spin' : ''} /> Atualizar</button>
              )}
            </header>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
