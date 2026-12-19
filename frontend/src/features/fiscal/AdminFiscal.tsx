import { useEffect, useState } from 'react';
import { FaShieldAlt, FaCoins, FaCheckCircle, FaArrowRight, FaFileAlt, FaDownload, FaSearch, FaClock } from 'react-icons/fa';
import { FiscalBalcao, FiscalRegras } from './FiscalBalcao';
import { FiscalAcompanhamento } from './FiscalAcompanhamento';
import { FiscalPortalLayout, type FiscalSection } from './FiscalPortalLayout';
import type { FiscalProfile } from './fiscalProfiles';
import { requestFiscal as request, type FiscalRole } from './fiscalApi';
import { FiscalRascunhos, type Draft } from './FiscalRascunhos';
import { FiscalEquipe } from './FiscalEquipe';
import { FiscalManual } from './FiscalManual';
import './fiscal.css';
import './fiscalPortal.css';

const statuses: Record<string, string> = { emitida: 'Autorizada', rejeitada: 'Rejeitada', pendente: 'Pendente', cancelada: 'Cancelada', erro: 'Erro' };
type Nota = { nota_id: number; status: string; nfse_numero?: string; tomador_razao?: string; competencia?: string; valor?: string; erro?: string };
type Prontidao = { pronto: boolean; itens: { id: string; estado: string; titulo: string; detalhe: string }[] };
type Certificado = { definido: boolean; validade: string | null; dias_restantes: number | null; status: string; cnpj?: string; razao_social?: string };
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export default function AdminFiscal({ role = 'admin', expanded = false, onSignOut }: { role?: FiscalRole; expanded?: boolean; onSignOut?: () => Promise<void> }) {
  const [config, setConfig] = useState<{ configurado: boolean; ambiente: string } | null>(null);
  const [saldo, setSaldo] = useState<number | null>(null);
  const [ready, setReady] = useState<Prontidao | null>(null);
  const [certificado, setCertificado] = useState<Certificado | null>(null);
  const [section, setSection] = useState<FiscalSection>(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('secao') === 'manual' ? 'ajuda' : 'resumo');
  const [saleProfile, setSaleProfile] = useState<FiscalProfile>('balcao');
  const [draft, setDraft] = useState<Draft>();
  const [search, setSearch] = useState('');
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
  const [download, setDownload] = useState(false);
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
  async function baixar(id: number, formato: 'xml' | 'danfse') {
    setDownload(true); setHistoryError('');
    try {
      const blob = await (await request(`notas/${id}/${formato}`)).blob();
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `nfse-${id}.${formato === 'xml' ? 'xml' : 'pdf'}`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { setHistoryError(err instanceof Error ? err.message : 'Falha no download.'); }
    finally { setDownload(false); }
  }
  const visible = notas.filter(n => `${n.nota_id} ${n.nfse_numero || ''} ${n.tomador_razao || ''}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  const pending = ready?.itens.filter(item => item.estado !== 'ok') || [];
  const complete = ready?.itens.filter(item => item.estado === 'ok').length || 0;
  function openSale(profile: FiscalProfile = 'balcao') {
    setDraft(undefined);
    setSaleProfile(profile);
    setSection('balcao');
  }
  function navigate(sectionId: FiscalSection) {
    if (section !== 'balcao' && sectionId === 'balcao') openSale();
    else setSection(sectionId);
  }
  function exportar() {
    const cell = (value: unknown) => `"${String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [['Nota', 'Identificador', 'Tomador', 'Competência', 'Valor (R$)', 'Situação'], ...visible.map(n => [n.nfse_numero, n.nota_id, n.tomador_razao, n.competencia, n.valor, statuses[n.status] || n.status])];
    const blob = new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob), anchor = document.createElement('a');
    anchor.href = url; anchor.download = `notas-vagafogo-pagina-${offset / 20 + 1}.csv`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <FiscalPortalLayout section={section} pending={pending.length} loading={loading} role={role} expanded={expanded} onSection={navigate} onRefresh={() => setReload(v => v + 1)} onNewSale={openSale} onSignOut={onSignOut}>
    {section === 'configuracao' && <div className="fiscal-company"><span><FaShieldAlt />{certificado?.razao_social || 'Fazenda Vagafogo'}{certificado?.cnpj && <small>CNPJ {certificado.cnpj}</small>}</span><small>{updatedAt ? `Consulta às ${updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : loading ? 'Consultando emissor…' : 'Consulta indisponível'}</small></div>}
    {section === 'balcao' && <FiscalBalcao key={draft?.id || 'new'} perfilInicial={saleProfile} draft={draft} draftEnabled={expanded} podeEmitirOficial={role !== 'contador'} request={request} regras={() => setSection('configuracao')} acompanhar={() => { setSection('acompanhamento'); setReload(value => value + 1); }} saldo={saldo} />}
    {section === 'acompanhamento' && <FiscalAcompanhamento request={request} />}
    {section === 'rascunhos' && expanded && <FiscalRascunhos request={request} onNew={() => openSale()} onOpen={selected => { setDraft(selected); setSection('balcao'); }} />}
    {section === 'acessos' && expanded && role !== 'contador' && <FiscalEquipe request={request} canManageAdmins={role === 'admin'} />}
    {error && <p role="alert" className="fiscal-alert">{error}</p>}
    {loading ? <p role="status">Consultando integração fiscal…</p> : config && <>
      {(section === 'resumo' || section === 'configuracao') && <div className="fiscal-cards"><article><FaShieldAlt className="fiscal-card-icon" /><span>Conexão com o emissor</span><strong>{!config.configurado ? 'Aguardando configuração' : saldo !== null ? 'Conexão verificada' : 'Verificação indisponível'}</strong><small>{config.configurado ? (config.ambiente === 'teste' ? 'Teste · sem valor fiscal' : 'Ambiente de produção') : 'Credencial pendente no servidor'}</small></article><article><FaCheckCircle className="fiscal-card-icon" /><span>Certificado A1</span><strong>{certificado ? (certificado.definido ? certificado.status === 'vencido' ? 'Vencido' : certificado.status === 'atencao' ? 'Próximo do vencimento' : 'Ativo' : 'Aguardando envio') : config.ambiente === 'teste' ? 'Dispensado no teste' : 'Não consultado'}</strong>{certificado?.validade && <small>Validade: {Number.isNaN(Date.parse(certificado.validade)) ? certificado.validade : new Date(certificado.validade).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}{certificado.dias_restantes !== null ? ` · ${certificado.dias_restantes} dias restantes` : ''}</small>}<a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Gerenciar certificado</a></article><article><FaCoins className="fiscal-card-icon" /><span>Créditos disponíveis</span><strong className="fiscal-credit-value">{saldo ?? '—'}<small>{saldo !== null ? 'notas' : ''}</small></strong><small>{saldo === 0 ? 'Recarregue antes da próxima emissão' : 'Saldo consultado no Notas Dev'}</small><a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Gerenciar créditos</a></article></div>}
      {!config.configurado && <div className="fiscal-box"><h3>Conecte o Notas Dev</h3><p>A conexão precisa ser ativada no servidor para consultar notas, certificado e saldo aqui.</p><p>Conclua o cadastro fiscal e o certificado A1 no emissor.</p><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Configurar certificado A1 ↗</a></div>}
      {section === 'configuracao' && ready && <div className="fiscal-box"><h3>{ready.pronto ? 'Empresa pronta para emitir' : 'Preparação para emissão'}</h3><ul>{ready.itens.map(item => <li key={item.id}><span className={`fiscal-badge fiscal-badge--${item.estado}`}>{item.estado === 'ok' ? 'Concluído' : item.estado === 'falta' ? 'Pendente' : 'Atenção'}</span><div><strong>{item.titulo}</strong><p>{item.detalhe}</p></div></li>)}</ul><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Revisar dados de emissão ↗</a></div>}
    </>}
    {section === 'resumo' && <div className="fiscal-overview">
      <article className="fiscal-box fiscal-readiness">
        <div className="fiscal-box-heading">
          <h2>{ready?.pronto ? 'Tudo pronto para emitir' : 'Preparação para emitir'}</h2>
          <span className="fiscal-progress-number">{ready ? `${complete}/${ready.itens.length}` : '—'}</span>
        </div>
        {ready && <div className="fiscal-progress" role="progressbar" aria-label="Preparação fiscal" aria-valuemin={0} aria-valuemax={ready.itens.length || 1} aria-valuenow={complete}>
          <span style={{ width: `${ready.itens.length ? complete / ready.itens.length * 100 : 0}%` }} />
        </div>}
        <p>{ready ? (ready.pronto ? 'O checklist do emissor está completo.' : `${pending.length} ${pending.length === 1 ? 'pendência' : 'pendências'} no emissor.`) : 'Consulte a configuração fiscal para ver a situação do emissor.'}</p>
        <div className="fiscal-next-items">{pending.slice(0, 2).map(item => (
          <a href={`https://notas.dev/app/${item.id === 'creditos' ? 'pagamentos' : item.id === 'certificado' ? 'certificado' : 'configuracoes'}`} key={item.id} target="_blank" rel="noopener noreferrer">
            <span><FaClock aria-hidden="true" />{item.titulo}</span><FaArrowRight aria-hidden="true" />
          </a>
        ))}</div>
        <button className="fiscal-text-button" type="button" onClick={() => setSection('configuracao')}>Ver configuração fiscal <FaArrowRight aria-hidden="true" /></button>
      </article>
      <article className="fiscal-box fiscal-shortcuts">
        <h2>Consultar notas</h2>
        <button type="button" onClick={() => setSection('acompanhamento')}><FaFileAlt aria-hidden="true" /><span><strong>Acompanhar emissões</strong><small>Autorizações, rejeições, PDF e XML</small></span><FaArrowRight aria-hidden="true" /></button>
        <button type="button" onClick={() => setSection('historico')}><FaSearch aria-hidden="true" /><span><strong>Histórico de serviços</strong><small>Consulte NFS-e por competência</small></span><FaArrowRight aria-hidden="true" /></button>
      </article>
    </div>}
    {section === 'configuracao' && <><div className="fiscal-box"><h3>Cadastro e orientação da contabilidade</h3>{certificado?.razao_social && <p><strong>{certificado.razao_social}</strong>{certificado.cnpj ? ` · CNPJ ${certificado.cnpj}` : ''}</p>}<p>Confirme os códigos de serviço, inscrição municipal, regime tributário, alíquotas e retenções com a contabilidade antes de emitir.</p><div className="fiscal-links"><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Dados de emissão ↗</a><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Certificado A1 ↗</a></div></div><FiscalRegras request={request} /></>}
    {section === 'historico' && <div className="fiscal-box fiscal-history" aria-busy={loading || historyLoading}><div className="fiscal-box-heading"><div><h2>Notas de serviço (NFS-e)</h2><p>Consulte por competência e baixe os documentos autorizados.</p></div><button onClick={exportar} disabled={historyLoading || !visible.length}><FaDownload /> Exportar página CSV</button></div><div className="fiscal-filters"><label className="fiscal-search">Buscar nesta página<div><FaSearch /><input type="search" placeholder="Número ou tomador" value={search} onChange={e => setSearch(e.target.value)} /></div></label><label>Situação<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); setSearch(''); }}><option value="">Todas</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>Competência<input type="month" value={mes} onChange={e => { setMes(e.target.value); setOffset(0); setSearch(''); }} /></label><button type="button" onClick={() => { setMes(''); setStatus(''); setOffset(0); setSearch(''); }}>Limpar filtros</button></div>
      <div className="fiscal-table"><table><thead><tr><th scope="col">Nota</th><th scope="col">Tomador</th><th scope="col">Competência</th><th scope="col">Valor</th><th scope="col">Situação</th><th scope="col">Documentos</th></tr></thead><tbody>{visible.map(n => <tr key={n.nota_id}><td>{n.nfse_numero || `#${n.nota_id}`}</td><td>{n.tomador_razao || 'Não identificado'}</td><td>{n.competencia || '—'}</td><td>{n.valor != null && Number.isFinite(Number(n.valor)) ? money(Number(n.valor)) : '—'}</td><td><span className={`fiscal-badge fiscal-badge--${n.status}`}>{statuses[n.status] || n.status}</span>{n.erro && <p>{n.erro}</p>}</td><td>{['emitida', 'cancelada'].includes(n.status) ? <div className="fiscal-docs"><button aria-label={`Baixar PDF da nota ${n.nfse_numero || n.nota_id}`} disabled={download} onClick={() => void baixar(n.nota_id, 'danfse')}>PDF</button><button aria-label={`Baixar XML da nota ${n.nfse_numero || n.nota_id}`} disabled={download} onClick={() => void baixar(n.nota_id, 'xml')}>XML</button></div> : '—'}</td></tr>)}</tbody></table></div>
      {historyError && <p role="alert" className="fiscal-alert">{historyError}</p>}
      {historyLoading && <p role="status" className="fiscal-help">Consultando notas de serviço…</p>}
      {!loading && !historyLoading && !historyError && visible.length === 0 && <div className="fiscal-empty"><FaFileAlt /><h3>Nenhuma nota nesta consulta</h3><p>{!connected ? 'O histórico aparecerá após conectar o emissor.' : 'Ajuste os filtros ou consulte outra página para encontrar documentos.'}</p></div>}
      <div className="fiscal-pagination"><small>{visible.length} notas exibidas · até 20 por página · CSV exporta a página atual</small><button disabled={historyLoading || offset === 0} onClick={() => { setOffset(v => Math.max(0, v - 20)); setSearch(''); }}>Anterior</button><span>Página {offset / 20 + 1}</span><button disabled={historyLoading || notas.length < 20} onClick={() => { setOffset(v => v + 20); setSearch(''); }}>Próxima</button></div>
    </div>}
    {section === 'ajuda' && <FiscalManual />}
    <footer className="fiscal-page-footer"><span><FaShieldAlt aria-hidden="true" /> Acesso restrito à equipe autorizada</span><span>Emissão e custódia do A1 pelo Notas Dev</span></footer>
  </FiscalPortalLayout>;
}
