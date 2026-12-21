import { FiscalGlyph } from './FiscalGlyph';
import { useEffect, useState } from 'react';
import { FiscalBalcao, FiscalImportarCatalogo, FiscalRegras, type CorrecaoFiscal } from './FiscalBalcao';
import { FiscalAcompanhamento } from './FiscalAcompanhamento';
import { FiscalCaixaMisto } from './FiscalCaixaMisto';
import { FiscalPdv } from './FiscalPdv';
import { FiscalPdvCatalogo } from './FiscalPdvCatalogo';
import { FiscalReservas } from './FiscalReservas';
import { FiscalPortalLayout, type FiscalSection } from './FiscalPortalLayout';
import type { FiscalProfile } from './fiscalProfiles';
import { requestFiscal as request, type FiscalRole } from './fiscalApi';
import { FiscalRascunhos, type Draft } from './FiscalRascunhos';
import { FiscalEquipe } from './FiscalEquipe';
import { FiscalManual } from './FiscalManual';
import { FiscalDashboard } from './FiscalDashboard';
import { FiscalHeading, FiscalIcon } from './FiscalHeading';
import './fiscal.css';
import './fiscalPortal.css';

const statuses: Record<string, string> = { emitida: 'Autorizada', rejeitada: 'Rejeitada', pendente: 'Pendente', cancelada: 'Cancelada', erro: 'Erro' };
type Nota = { nota_id: number; status: string; nfse_numero?: string; tomador_razao?: string; competencia?: string; valor?: string; erro?: string };
type Prontidao = { pronto: boolean; itens: { id: string; estado: string; titulo: string; detalhe: string }[] };
type Certificado = { definido: boolean; validade: string | null; dias_restantes: number | null; status: string; cnpj?: string; razao_social?: string };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const configSections = [
  { id: 'fiscal-conexao', label: 'Conexão e créditos', icon: 'connection' },
  { id: 'fiscal-prontidao', label: 'Preparação do emissor', icon: 'review' },
  { id: 'fiscal-regras', label: 'Regras de emissão', icon: 'settings' },
] as const;
const opcoesPdv = [
  { id: 'itens', label: 'Produtos e serviços', icon: 'catalog' },
  { id: 'importacao', label: 'Importar planilha', icon: 'sheet' },
  { id: 'teste', label: 'Simulação do caixa', icon: 'register' },
] as const;

function salvarArquivo(blob: Blob, nome: string) {
  const url = URL.createObjectURL(blob), anchor = document.createElement('a');
  anchor.href = url; anchor.download = nome; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AdminFiscal({ role = 'admin', expanded = false, onSignOut }: { role?: FiscalRole; expanded?: boolean; onSignOut?: () => Promise<void> }) {
  const [config, setConfig] = useState<{ configurado: boolean; ambiente: string } | null>(null);
  const [saldo, setSaldo] = useState<number | null>(null);
  const [ready, setReady] = useState<Prontidao | null>(null);
  const [certificado, setCertificado] = useState<Certificado | null>(null);
  const [section, setSection] = useState<FiscalSection>(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('secao') === 'manual' ? 'ajuda' : 'resumo');
  const [opcaoPdv, setOpcaoPdv] = useState<(typeof opcoesPdv)[number]['id']>('itens');
  const [saleProfile, setSaleProfile] = useState<FiscalProfile>('balcao');
  const [draft, setDraft] = useState<Draft>();
  const [correcao, setCorrecao] = useState<CorrecaoFiscal>();
  const [diasResumo, setDiasResumo] = useState<7 | 30>(7);
  const [search, setSearch] = useState('');
  const [buscaEmissao, setBuscaEmissao] = useState('');
  const [buscaReserva, setBuscaReserva] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [notas, setNotas] = useState<Nota[]>([]);
  const [status, setStatus] = useState('');
  const [mes, setMes] = useState('');
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [download, setDownload] = useState<'documento' | 'zip' | null>(null);
  useEffect(() => {
    let active = true;
    setLoading(true); setError('');
    void (async () => {
      try {
        const conf = await (await request('status')).json();
        if (!active) return;
        setConfig(conf);
        if (!conf.configurado) {
          setSaldo(null); setReady(null); setCertificado(null);
          return;
        }
        const results = await Promise.allSettled([
          request('saldo').then(r => r.json()),
          ...(conf.ambiente === 'teste' ? [] : [request('prontidao').then(r => r.json()), request('certificado').then(r => r.json())]),
        ]);
        if (!active) return;
        setSaldo(results[0].status === 'fulfilled' ? results[0].value.notas_disponiveis : null);
        setReady(results[1]?.status === 'fulfilled' ? results[1].value.prontidao : null);
        setCertificado(results[2]?.status === 'fulfilled' ? results[2].value.certificado : null);
        setUpdatedAt(new Date());
        const failed = results.find(r => r.status === 'rejected');
        if (failed?.status === 'rejected') setError(failed.reason instanceof Error ? failed.reason.message : 'Uma consulta falhou. Atualize para tentar novamente.');
      } catch (err) { if (active) setError(err instanceof Error ? err.message : 'Falha ao consultar a integração.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [reload]);
  const connected = config?.configurado;
  useEffect(() => {
    if (section !== 'historico' || !connected) return;
    let active = true;
    const query = new URLSearchParams({ offset: String(offset), ...(status ? { status } : {}), ...(mes ? { competencia: mes } : {}) });
    setHistoryLoading(true); setHistoryError(''); setNotas([]);
    void request(`notas?${query}`).then(r => r.json()).then(result => {
      if (active) setNotas(Array.isArray(result.notas) ? result.notas : []);
    }).catch(err => {
      if (active) setHistoryError(err instanceof Error ? err.message : 'Histórico indisponível. Tente atualizar.');
    }).finally(() => {
      if (active) setHistoryLoading(false);
    });
    return () => { active = false; };
  }, [section, connected, offset, status, mes, reload]);
  async function baixar(path: string, filename: string, tipo: 'documento' | 'zip' = 'documento') {
    setDownload(tipo); setHistoryError('');
    try {
      salvarArquivo(await (await request(path)).blob(), filename);
    } catch (err) { setHistoryError(err instanceof Error ? err.message : 'Falha no download.'); }
    finally { setDownload(null); }
  }
  const visible = notas.filter(n => `${n.nota_id} ${n.nfse_numero || ''} ${n.tomador_razao || ''}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  const documentIds = visible.filter(n => ['emitida', 'cancelada'].includes(n.status)).map(n => n.nota_id);
  const pending = ready?.itens.filter(item => item.estado !== 'ok') || [];
  const complete = ready?.itens.filter(item => item.estado === 'ok').length || 0;
  function openSale(profile: FiscalProfile = 'balcao') {
    setDraft(undefined);
    setCorrecao(undefined);
    setSaleProfile(profile);
    setSection('balcao');
  }
  function navigate(sectionId: FiscalSection) {
    if (section !== 'balcao' && sectionId === 'balcao') openSale();
    else {
      if (sectionId === 'acompanhamento' && section !== sectionId) setBuscaEmissao('');
      if (sectionId === 'reservas' && section !== sectionId) setBuscaReserva('');
      if (sectionId === 'produtos') setOpcaoPdv('itens');
      setSection(sectionId);
    }
  }
  function exportar() {
    const cell = (value: unknown) => `"${String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [['Nota', 'Identificador', 'Tomador', 'Competência', 'Valor (R$)', 'Situação'], ...visible.map(n => [n.nfse_numero, n.nota_id, n.tomador_razao, n.competencia, n.valor, statuses[n.status] || n.status])];
    const blob = new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    salvarArquivo(blob, `notas-vagafogo-pagina-${offset / 20 + 1}.csv`);
  }
  return <FiscalPortalLayout section={section} pending={pending.length} loading={loading} role={role} expanded={expanded} onSection={navigate} onRefresh={() => setReload(v => v + 1)} onNewSale={openSale} onSignOut={onSignOut}
    dashboard={section === 'resumo' && <FiscalDashboard request={request} expanded={expanded} reload={reload} navigate={navigate}
      dias={diasResumo} setDias={setDiasResumo}
      abrirReserva={id => { setBuscaReserva(id); setSection('reservas'); }}
      corrigirNota={role === 'contador' ? undefined : nota => {
        if (!nota.referenciaVenda || nota.reservaId) return;
        setDraft(undefined);
        setSaleProfile(nota.modelo === 'nfse' ? 'trilha' : 'balcao');
        setCorrecao({ referenciaVenda: nota.referenciaVenda, modelo: nota.modelo, centavos: nota.centavos, motivo: nota.motivo });
        setSection('balcao');
      }} />}>
    {section === 'configuracao' && <div className="fiscal-company"><span><FiscalGlyph art="security" />{certificado?.razao_social || 'Fazenda Vagafogo'}{certificado?.cnpj && <small>CNPJ {certificado.cnpj}</small>}</span><small>{updatedAt ? `Consulta às ${updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : loading ? 'Consultando emissor…' : 'Consulta indisponível'}</small></div>}
    {section === 'configuracao' && <nav className="fiscal-jump-grid" aria-label="Partes da configuração fiscal">
      {configSections.map(({ id, label, icon }) => <a key={id} href={`#${id}`}><FiscalIcon icon={icon} /> <span>{label}</span></a>)}
    </nav>}
    {section === 'balcao' && <FiscalBalcao key={draft?.id || correcao?.referenciaVenda || 'new'} perfilInicial={saleProfile} draft={draft} correcao={correcao} draftEnabled={expanded} podeEmitirOficial={role !== 'contador'} request={request} regras={() => setSection('configuracao')} abrirCatalogo={role === 'contador' ? undefined : () => { setOpcaoPdv('importacao'); setSection('produtos'); }} acompanhar={(filtro = '') => { setBuscaEmissao(filtro); setSection('acompanhamento'); setReload(value => value + 1); }} saldo={saldo} />}
    {section === 'balcao' && role !== 'contador' && !draft && !correcao && <button type="button" onClick={() => setSection('pdv')}><FiscalGlyph art="basket" /> Abrir caixa para venda mista</button>}
    {section === 'pdv' && role !== 'contador' && <FiscalPdv request={request} editarCatalogo={() => navigate('produtos')}
      acompanhar={referencia => { setBuscaEmissao(referencia); setSection('acompanhamento'); }} />}
    {section === 'produtos' && <>
      {role !== 'contador' && <nav className="pdv-config-opcoes" aria-label="Configuração do caixa">{opcoesPdv.map(({ id, label, icon }) => <button type="button" key={id}
        aria-pressed={opcaoPdv === id} onClick={() => setOpcaoPdv(id)}><FiscalGlyph art={icon} /> {label}</button>)}</nav>}
      {role !== 'contador' && opcaoPdv === 'itens' && <FiscalPdvCatalogo request={request} irAoCaixa={() => setSection('pdv')} />}
      {role !== 'contador' && opcaoPdv === 'importacao' && <FiscalImportarCatalogo request={request} />}
      {(role === 'contador' || opcaoPdv === 'teste') && <FiscalCaixaMisto request={request} acompanhar={filtro => { setBuscaEmissao(filtro); setSection('acompanhamento'); }} />}
    </>}
    {section === 'acompanhamento' && <FiscalAcompanhamento request={request} buscaInicial={buscaEmissao} />}
    {section === 'reservas' && <FiscalReservas request={request} podeRevisar={role !== 'contador'} refresh={reload} buscaInicial={buscaReserva} />}
    {section === 'rascunhos' && expanded && <FiscalRascunhos request={request} onNew={() => openSale()} onOpen={selected => { setCorrecao(undefined); setDraft(selected); setSection('balcao'); }} />}
    {section === 'acessos' && expanded && role !== 'contador' && <FiscalEquipe request={request} canManageAdmins={role === 'admin'} />}
    {error && <p role="alert" className="fiscal-alert">{error}</p>}
    {(section === 'resumo' || section === 'configuracao') && <section className="fiscal-content-group" id="fiscal-conexao" aria-labelledby="fiscal-conexao-title">
      <FiscalHeading icon="connection" id="fiscal-conexao-title" title={section === 'resumo' ? 'Situação do emissor' : 'Conexão e créditos'} />
      {loading ? <p role="status">Consultando integração fiscal…</p> : config && <>
        <div className="fiscal-cards">
          <article><FiscalIcon icon="connection" /><span>Conexão com o emissor</span><strong>{!config.configurado ? 'Aguardando configuração' : saldo !== null ? 'Conexão verificada' : 'Verificação indisponível'}</strong><small>{config.configurado ? (config.ambiente === 'teste' ? 'Teste · sem valor fiscal' : 'Ambiente de produção') : 'Credencial pendente no servidor'}</small></article>
          <article><FiscalIcon icon="security" tone="blue" /><span>Certificado A1</span><strong>{certificado ? (certificado.definido ? certificado.status === 'vencido' ? 'Vencido' : certificado.status === 'atencao' ? 'Próximo do vencimento' : 'Ativo' : 'Aguardando envio') : config.ambiente === 'teste' ? 'Dispensado no teste' : 'Não consultado'}</strong>{certificado?.validade && <small>Validade {Number.isNaN(Date.parse(certificado.validade)) ? certificado.validade : new Date(certificado.validade).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}{certificado.dias_restantes !== null ? ` · ${certificado.dias_restantes} dias restantes` : ''}</small>}<a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Gerenciar certificado</a></article>
          <article><FiscalIcon icon="credits" tone="sand" /><span>Créditos disponíveis</span><strong className="fiscal-credit-value">{saldo ?? '—'}<small>{saldo !== null ? 'notas' : ''}</small></strong><small>{saldo === 0 ? 'Recarregue antes da próxima emissão' : 'Saldo consultado no Notas Dev'}</small><a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Gerenciar créditos</a></article>
        </div>
        {!config.configurado && <p className="fiscal-notice">A conexão precisa ser ativada no servidor para consultar notas, certificado e saldo aqui.</p>}
      </>}
    </section>}
    {section === 'configuracao' && <section className="fiscal-box fiscal-checklist" id="fiscal-prontidao" aria-labelledby="fiscal-prontidao-title">
      <FiscalHeading icon="review" id="fiscal-prontidao-title" title="Preparação do emissor"
        detail="Consulte os requisitos do Notas Dev para emissão de serviços. As regras de balcão têm aprovação própria abaixo."
        actions={<a className="fiscal-action-link" href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Abrir cadastro no Notas Dev <FiscalGlyph art="forward" /></a>} />
      {ready ? <ul>{ready.itens.map(item => <li key={item.id}><span className={`fiscal-badge fiscal-badge--${item.estado}`}>{item.estado === 'ok' ? 'Concluído' : item.estado === 'falta' ? 'Pendente' : 'Atenção'}</span><div><strong>{item.titulo}</strong><p>{item.detalhe}</p></div></li>)}</ul>
        : <p className="fiscal-help">{loading ? 'Consultando os requisitos…' : 'Não foi possível obter a situação dos requisitos neste ambiente.'}</p>}
    </section>}
    {section === 'resumo' && <div className="fiscal-overview">
      <article className="fiscal-box fiscal-readiness">
        <div className="fiscal-box-heading">
          <div className="fiscal-section-title"><FiscalIcon icon="review" /><h2>Preparação do emissor</h2></div>
          <span className="fiscal-progress-number">{ready ? `${complete}/${ready.itens.length}` : '—'}</span>
        </div>
        {ready && <div className="fiscal-progress" role="progressbar" aria-label="Preparação fiscal" aria-valuemin={0} aria-valuemax={ready.itens.length || 1} aria-valuenow={complete}>
          <span style={{ width: `${ready.itens.length ? complete / ready.itens.length * 100 : 0}%` }} />
        </div>}
        <p>{ready ? (ready.pronto ? 'O checklist do emissor está completo.' : `${pending.length} ${pending.length === 1 ? 'pendência' : 'pendências'} no emissor.`) : 'Consulte a configuração fiscal para ver a situação do emissor.'}</p>
        <div className="fiscal-next-items">{pending.slice(0, 2).map(item => (
          <a href={`https://notas.dev/app/${item.id === 'creditos' ? 'pagamentos' : item.id === 'certificado' ? 'certificado' : 'configuracoes'}`} key={item.id} target="_blank" rel="noopener noreferrer">
            <span><FiscalGlyph art="pending" />{item.titulo}</span><FiscalGlyph art="forward" />
          </a>
        ))}</div>
        <button className="fiscal-text-button" type="button" onClick={() => setSection('configuracao')}>Ver configuração fiscal <FiscalGlyph art="forward" /></button>
      </article>
    </div>}
    {section === 'configuracao' && <FiscalRegras request={request} refresh={reload} />}
    {section === 'historico' && <div className="fiscal-box fiscal-history fiscal-services" aria-busy={loading || historyLoading}>
      <FiscalHeading icon="calendar" title="Notas de serviço (NFS-e)" detail="Filtre por competência ou situação. Use a busca para localizar uma nota na página atual." />
      <div className="fiscal-filters">
        <label className="fiscal-search">Buscar nesta página<div><FiscalGlyph art="search" /><input type="search" aria-label="Buscar nesta página" placeholder="Número ou tomador" value={search} onChange={e => setSearch(e.target.value)} /></div></label>
        <label><span><FiscalGlyph art="filter" /> Situação</span><select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); setSearch(''); }}><option value="">Todas</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        <label><span><FiscalGlyph art="calendar" /> Competência</span><input type="month" value={mes} onChange={e => { setMes(e.target.value); setOffset(0); setSearch(''); }} /></label>
        <button type="button" onClick={() => { setMes(''); setStatus(''); setOffset(0); setSearch(''); }}>Limpar filtros</button>
      </div>
      <div className="fiscal-export-bar">
        <div><strong>Exportar resultados</strong><small>CSV com os dados exibidos. ZIP com PDF e XML das notas disponíveis nesta página.</small></div>
        <div className="fiscal-docs">
          <button type="button" onClick={exportar} disabled={historyLoading || !visible.length}><FiscalGlyph art="sheet" /> Exportar página CSV</button>
          <button type="button" onClick={() => void baixar(`notas/zip?${new URLSearchParams({ ids: documentIds.join(',') })}`, `nfse-vagafogo-pagina-${offset / 20 + 1}.zip`, 'zip')}
            disabled={historyLoading || !!download || !documentIds.length}><FiscalGlyph art="download" /> {download === 'zip' ? 'Preparando ZIP…' : 'Baixar PDF e XML em ZIP'}</button>
        </div>
      </div>
      {visible.length > 0 && <div className="fiscal-table"><table role="table" aria-label="Resultados de notas de serviço"><thead role="rowgroup"><tr role="row"><th scope="col">Nota</th><th scope="col">Tomador</th><th scope="col">Competência</th><th scope="col">Valor</th><th scope="col">Situação</th><th scope="col">Documentos</th></tr></thead>
        <tbody role="rowgroup">{visible.map(n => <tr role="row" key={n.nota_id}>
          <td role="cell" data-label="Nota">{n.nfse_numero || `#${n.nota_id}`}</td>
          <td role="cell" data-label="Tomador">{n.tomador_razao || 'Não identificado'}</td>
          <td role="cell" data-label="Competência">{n.competencia || '—'}</td>
          <td role="cell" data-label="Valor">{n.valor != null && Number.isFinite(Number(n.valor)) ? money(Number(n.valor)) : '—'}</td>
          <td role="cell" data-label="Situação"><div><span className={`fiscal-badge fiscal-badge--${n.status}`}>{statuses[n.status] || n.status}</span>{n.erro && <p>{n.erro}</p>}</div></td>
          <td role="cell" data-label="Documentos">{['emitida', 'cancelada'].includes(n.status) ? <div className="fiscal-docs">
            <button type="button" aria-label={`Baixar PDF da nota ${n.nfse_numero || n.nota_id}`} disabled={!!download} onClick={() => void baixar(`notas/${n.nota_id}/danfse`, `nfse-${n.nota_id}.pdf`)}><FiscalGlyph art="pdf" /> PDF</button>
            <button type="button" aria-label={`Baixar XML da nota ${n.nfse_numero || n.nota_id}`} disabled={!!download} onClick={() => void baixar(`notas/${n.nota_id}/xml`, `nfse-${n.nota_id}.xml`)}><FiscalGlyph art="xml" /> XML</button>
          </div> : '—'}</td>
        </tr>)}</tbody></table></div>}
      {historyError && <p role="alert" className="fiscal-alert">{historyError}</p>}
      {historyLoading && <p role="status" className="fiscal-help">Consultando notas de serviço…</p>}
      {!loading && !historyLoading && !historyError && visible.length === 0 && <div className="fiscal-empty"><FiscalGlyph art="documents" /><h3>Nenhuma nota nesta consulta</h3><p>{!connected ? 'O histórico aparecerá após conectar o emissor.' : 'Ajuste os filtros ou consulte outra página para encontrar documentos.'}</p></div>}
      <div className="fiscal-pagination"><small>{visible.length} {visible.length === 1 ? 'nota exibida' : 'notas exibidas'} · até 20 por página</small><button disabled={historyLoading || offset === 0} onClick={() => { setOffset(v => Math.max(0, v - 20)); setSearch(''); }}>Anterior</button><span>Página {offset / 20 + 1}</span><button disabled={historyLoading || notas.length < 20} onClick={() => { setOffset(v => v + 20); setSearch(''); }}>Próxima</button></div>
    </div>}
    {section === 'ajuda' && <FiscalManual />}
    <footer className="fiscal-page-footer"><span><FiscalGlyph art="security" /> Acesso restrito à equipe autorizada</span><span>Emissão e custódia do A1 pelo Notas Dev</span></footer>
  </FiscalPortalLayout>;
}
