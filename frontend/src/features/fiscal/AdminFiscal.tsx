import { useEffect, useState } from 'react';
import { FaSyncAlt, FaShieldAlt, FaCoins, FaCheckCircle, FaArrowRight, FaFileAlt, FaDownload, FaSearch, FaClock } from 'react-icons/fa';
import { auth } from '../../../firebase';
import { FiscalBalcao, FiscalRegras } from './FiscalBalcao';
import { FiscalAcompanhamento } from './FiscalAcompanhamento';
import './fiscal.css';

const BASE = import.meta.env.VITE_API_BASE ?? 'https://vagafogo-production.up.railway.app';
const statuses: Record<string, string> = { emitida: 'Autorizada', rejeitada: 'Rejeitada', pendente: 'Pendente', cancelada: 'Cancelada', erro: 'Erro' };
type Nota = { nota_id: number; status: string; nfse_numero?: string; tomador_razao?: string; competencia?: string; valor?: string; erro?: string };
type Prontidao = { pronto: boolean; itens: { id: string; estado: string; titulo: string; detalhe: string }[] };
type Certificado = { definido: boolean; validade: string | null; dias_restantes: number | null; status: string; cnpj?: string; razao_social?: string };
async function request(path: string, init?: RequestInit) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Entre novamente no painel para consultar as notas.');
  const response = await fetch(`${BASE}/crm/fiscal/${path}`, {
    ...init, headers: { ...(init?.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` }, cache: 'no-store',
  });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(data.error || 'Não foi possível consultar as notas fiscais.');
  }
  return response;
}
const money = (value: number) => value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
export default function AdminFiscal() {
  const [config, setConfig] = useState<{ configurado: boolean; ambiente: string } | null>(null);
  const [saldo, setSaldo] = useState<number | null>(null);
  const [ready, setReady] = useState<Prontidao | null>(null);
  const [certificado, setCertificado] = useState<Certificado | null>(null);
  const [section, setSection] = useState<'resumo' | 'balcao' | 'acompanhamento' | 'historico' | 'configuracao' | 'ajuda'>('resumo');
  const [search, setSearch] = useState('');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [notas, setNotas] = useState<Nota[]>([]);
  const [status, setStatus] = useState('');
  const [mes, setMes] = useState('');
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [download, setDownload] = useState(false);
  useEffect(() => {
    let active = true;
    setLoading(true); setError(''); setReady(null); setSaldo(null); setNotas([]); setCertificado(null); setConfig(null); setUpdatedAt(null);
    void (async () => {
      try {
        const conf = await (await request('status')).json();
        if (!active) return;
        setConfig(conf);
        if (!conf.configurado) return;
        const query = new URLSearchParams({ offset: String(offset), ...(status ? { status } : {}), ...(mes ? { competencia: mes } : {}) });
        const results = await Promise.allSettled([
          request(`notas?${query}`).then(r => r.json()),
          request('saldo').then(r => r.json()),
          ...(conf.ambiente === 'teste' ? [] : [request('prontidao').then(r => r.json()), request('certificado').then(r => r.json())]),
        ]);
        if (!active) return;
        if (results[0].status === 'fulfilled') setNotas(Array.isArray(results[0].value.notas) ? results[0].value.notas : []);
        if (results[1].status === 'fulfilled') setSaldo(results[1].value.notas_disponiveis);
        if (results[2]?.status === 'fulfilled') setReady(results[2].value.prontidao);
        if (results[3]?.status === 'fulfilled') setCertificado(results[3].value.certificado);
        setUpdatedAt(new Date());
        const failed = results.find(r => r.status === 'rejected');
        if (failed?.status === 'rejected') setError(failed.reason instanceof Error ? failed.reason.message : 'Uma consulta falhou. Atualize para tentar novamente.');
      } catch (err) { if (active) setError(err instanceof Error ? err.message : 'Falha ao consultar a integração.'); }
      finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [status, mes, offset, reload]);
  async function baixar(id: number, formato: 'xml' | 'danfse') {
    setDownload(true); setError('');
    try {
      const blob = await (await request(`notas/${id}/${formato}`)).blob();
      const url = URL.createObjectURL(blob), anchor = document.createElement('a');
      anchor.href = url; anchor.download = `nfse-${id}.${formato === 'xml' ? 'xml' : 'pdf'}`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) { setError(err instanceof Error ? err.message : 'Falha no download.'); }
    finally { setDownload(false); }
  }
  const visible = notas.filter(n => `${n.nota_id} ${n.nfse_numero || ''} ${n.tomador_razao || ''}`.toLocaleLowerCase('pt-BR').includes(search.trim().toLocaleLowerCase('pt-BR')));
  const pending = ready?.itens.filter(item => item.estado !== 'ok') || [];
  const complete = ready?.itens.filter(item => item.estado === 'ok').length || 0;
  function exportar() {
    const cell = (value: unknown) => `"${String(value ?? '').replace(/^[=+@\-\t\r]/, "'$&").replace(/"/g, '""')}"`;
    const rows = [['Nota', 'Identificador', 'Tomador', 'Competência', 'Valor (R$)', 'Situação'], ...visible.map(n => [n.nfse_numero, n.nota_id, n.tomador_razao, n.competencia, n.valor, statuses[n.status] || n.status])];
    const blob = new Blob(['\uFEFF' + rows.map(row => row.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob), anchor = document.createElement('a');
    anchor.href = url; anchor.download = `notas-vagafogo-pagina-${offset / 20 + 1}.csv`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <section className="admin-tab-content fiscal" aria-busy={loading}>
    <header className="fiscal-header"><div><span className="fiscal-eyebrow">VAGAFOGO · GESTÃO FISCAL</span><h1>Notas fiscais<span>.</span></h1><p>Documentos, emissão e acompanhamento em um só lugar.</p></div><div className="fiscal-header-actions"><button type="button" onClick={() => setReload(v => v + 1)} disabled={loading}><FaSyncAlt className={loading ? 'fiscal-spin' : ''} /> Atualizar</button><button type="button" className="fiscal-primary" onClick={() => setSection('balcao')}>Nova nota de balcão <FaArrowRight /></button></div></header>
    <div className="fiscal-company"><span><FaShieldAlt />{certificado?.razao_social || 'Fazenda Vagafogo'}{certificado?.cnpj && <small>CNPJ {certificado.cnpj}</small>}</span><small>{updatedAt ? `Consulta às ${updatedAt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}` : loading ? 'Consultando emissor…' : 'Consulta indisponível'}</small></div>
    <nav className="fiscal-tabs" aria-label="Seções de notas fiscais">{([['resumo', 'Visão geral'], ['balcao', 'Emissão manual'], ['acompanhamento', 'Acompanhamento'], ['historico', 'Histórico e documentos'], ['configuracao', 'Configuração fiscal'], ['ajuda', 'Rotina e ajuda']] as const).map(([id, label]) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{label}{id === 'configuracao' && pending.length > 0 && <span>{pending.length}</span>}</button>)}</nav>
    {section === 'balcao' && <FiscalBalcao request={request} regras={() => setSection('configuracao')} acompanhar={() => setSection('acompanhamento')} saldo={saldo} />}
    {section === 'acompanhamento' && <FiscalAcompanhamento request={request} />}
    {error && <p role="alert" className="fiscal-alert">{error}</p>}
    {loading ? <p role="status">Consultando integração fiscal…</p> : config && <>
      {(section === 'resumo' || section === 'configuracao') && <div className="fiscal-cards"><article><FaShieldAlt className="fiscal-card-icon" /><span>Conexão com o emissor</span><strong>{!config.configurado ? 'Aguardando configuração' : saldo !== null ? 'Conexão verificada' : 'Verificação indisponível'}</strong><small>{config.configurado ? (config.ambiente === 'teste' ? 'Teste · sem valor fiscal' : 'Ambiente de produção') : 'Credencial pendente no servidor'}</small></article><article><FaCheckCircle className="fiscal-card-icon" /><span>Certificado A1</span><strong>{certificado ? (certificado.definido ? certificado.status === 'vencido' ? 'Vencido' : certificado.status === 'atencao' ? 'Próximo do vencimento' : 'Ativo' : 'Aguardando envio') : config.ambiente === 'teste' ? 'Dispensado no teste' : 'Não consultado'}</strong>{certificado?.validade && <small>Validade: {Number.isNaN(Date.parse(certificado.validade)) ? certificado.validade : new Date(certificado.validade).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}{certificado.dias_restantes !== null ? ` · ${certificado.dias_restantes} dias restantes` : ''}</small>}<a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Gerenciar certificado</a></article><article><FaCoins className="fiscal-card-icon" /><span>Créditos disponíveis</span><strong className="fiscal-credit-value">{saldo ?? '—'}<small>{saldo !== null ? 'notas' : ''}</small></strong><small>{saldo === 0 ? 'Recarregue antes da próxima emissão' : 'Saldo consultado no Notas Dev'}</small><a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Gerenciar créditos</a></article></div>}
      {!config.configurado && <div className="fiscal-box"><h3>Conecte o Notas Dev</h3><p>A conexão precisa ser ativada no servidor para consultar notas, certificado e saldo aqui.</p><p>Conclua o cadastro fiscal e o certificado A1 no emissor.</p><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Configurar certificado A1 ↗</a></div>}
      {section === 'configuracao' && ready && <div className="fiscal-box"><h3>{ready.pronto ? 'Empresa pronta para emitir' : 'Preparação para emissão'}</h3><ul>{ready.itens.map(item => <li key={item.id}><span className={`fiscal-badge fiscal-badge--${item.estado}`}>{item.estado === 'ok' ? 'Concluído' : item.estado === 'falta' ? 'Pendente' : 'Atenção'}</span><div><strong>{item.titulo}</strong><p>{item.detalhe}</p></div></li>)}</ul><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Revisar dados de emissão ↗</a></div>}
    </>}
    {section === 'resumo' && <div className="fiscal-overview"><article className="fiscal-box fiscal-readiness"><div className="fiscal-box-heading"><div><span className="fiscal-eyebrow">ANTES DE EMITIR</span><h2>{ready?.pronto ? 'Tudo pronto para a próxima nota' : 'Vamos concluir a preparação'}</h2></div><span className="fiscal-progress-number">{ready ? `${complete}/${ready.itens.length}` : '—'}</span></div><div className="fiscal-progress" role="progressbar" aria-label="Preparação fiscal" aria-valuemin={0} aria-valuemax={ready?.itens.length || 1} aria-valuenow={complete}><span style={{ width: `${ready?.itens.length ? complete / ready.itens.length * 100 : 0}%` }} /></div><p>{ready ? ready.pronto ? 'Revise cliente, serviço e valor antes de confirmar a emissão.' : `${pending.length} itens precisam de revisão para concluir a configuração.` : 'O checklist aparece quando a consulta ao emissor está disponível.'}</p><div className="fiscal-next-items">{pending.slice(0, 2).map(item => <a href={`https://notas.dev/app/${item.id === 'creditos' ? 'pagamentos' : item.id === 'certificado' ? 'certificado' : 'configuracoes'}`} key={item.id} target="_blank" rel="noopener noreferrer"><span><FaClock />{item.titulo}</span><FaArrowRight /></a>)}</div><button className="fiscal-text-button" onClick={() => setSection('configuracao')}>Ver checklist completo <FaArrowRight /></button></article><article className="fiscal-box fiscal-shortcuts"><span className="fiscal-eyebrow">ACESSO RÁPIDO</span><h2>O que você precisa fazer?</h2><button onClick={() => setSection('historico')}><FaFileAlt /><span><strong>Consultar notas e documentos</strong><small>Histórico, PDF e XML de NFS-e</small></span><FaArrowRight /></button><button onClick={() => { setSection('historico'); setStatus('rejeitada'); setOffset(0); setSearch(''); }}><FaSearch /><span><strong>Revisar notas rejeitadas</strong><small>Confira o retorno do emissor</small></span><FaArrowRight /></button><a href="https://notas.dev/app/emitente" target="_blank" rel="noopener noreferrer">Notas de produtos e consumo ↗</a><p className="fiscal-help">A configuração de produtos é separada da NFS-e de visitação.</p></article></div>}
    {section === 'configuracao' && <><div className="fiscal-box"><h3>Cadastro e orientação da contabilidade</h3>{certificado?.razao_social && <p><strong>{certificado.razao_social}</strong>{certificado.cnpj ? ` · CNPJ ${certificado.cnpj}` : ''}</p>}<p>Confirme os códigos de serviço, inscrição municipal, regime tributário, alíquotas e retenções com a contabilidade antes de emitir.</p><div className="fiscal-links"><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Dados de emissão ↗</a><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Certificado A1 ↗</a></div></div><FiscalRegras request={request} /></>}
    {(section === 'resumo' || section === 'historico') && <div className="fiscal-box fiscal-history"><div className="fiscal-box-heading"><div><span className="fiscal-eyebrow">NFS-e · SERVIÇOS</span><h3>{section === 'resumo' ? 'Notas da consulta atual' : 'Histórico de notas'}</h3><p>Consulte a competência e baixe os documentos autorizados.</p></div><button onClick={exportar} disabled={loading || !visible.length}><FaDownload /> Exportar página CSV</button></div><div className="fiscal-filters"><label className="fiscal-search">Buscar nesta página<div><FaSearch /><input type="search" placeholder="Número ou tomador" value={search} onChange={e => setSearch(e.target.value)} /></div></label><label>Situação<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); setSearch(''); }}><option value="">Todas</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>Competência<input type="month" value={mes} onChange={e => { setMes(e.target.value); setOffset(0); setSearch(''); }} /></label><button type="button" onClick={() => { setMes(''); setStatus(''); setOffset(0); setSearch(''); }}>Limpar filtros</button></div>
      <div className="fiscal-table"><table><thead><tr><th scope="col">Nota</th><th scope="col">Tomador</th><th scope="col">Competência</th><th scope="col">Valor</th><th scope="col">Situação</th><th scope="col">Documentos</th></tr></thead><tbody>{visible.map(n => <tr key={n.nota_id}><td>{n.nfse_numero || `#${n.nota_id}`}</td><td>{n.tomador_razao || 'Não identificado'}</td><td>{n.competencia || '—'}</td><td>{n.valor != null && Number.isFinite(Number(n.valor)) ? money(Number(n.valor)) : '—'}</td><td><span className={`fiscal-badge fiscal-badge--${n.status}`}>{statuses[n.status] || n.status}</span>{n.erro && <p>{n.erro}</p>}</td><td>{['emitida', 'cancelada'].includes(n.status) ? <div className="fiscal-docs"><button aria-label={`Baixar PDF da nota ${n.nfse_numero || n.nota_id}`} disabled={download} onClick={() => void baixar(n.nota_id, 'danfse')}>PDF</button><button aria-label={`Baixar XML da nota ${n.nfse_numero || n.nota_id}`} disabled={download} onClick={() => void baixar(n.nota_id, 'xml')}>XML</button></div> : '—'}</td></tr>)}</tbody></table></div>
      {!loading && visible.length === 0 && <div className="fiscal-empty"><FaFileAlt /><h3>{error ? 'Consulta indisponível' : 'Nenhuma nota nesta consulta'}</h3><p>{!config?.configurado ? 'O histórico aparecerá após conectar o emissor.' : error ? 'Histórico indisponível. Tente atualizar.' : 'Ajuste os filtros ou consulte outra página para encontrar documentos.'}</p></div>}
      <div className="fiscal-pagination"><small>{visible.length} notas exibidas · até 20 por página · CSV exporta a página atual</small><button disabled={loading || offset === 0} onClick={() => { setOffset(v => Math.max(0, v - 20)); setSearch(''); }}>Anterior</button><span>Página {offset / 20 + 1}</span><button disabled={loading || notas.length < 20} onClick={() => { setOffset(v => v + 20); setSearch(''); }}>Próxima</button></div>
    </div>}
    {section === 'ajuda' && <div className="fiscal-help-layout"><article className="fiscal-box"><span className="fiscal-eyebrow">ROTINA DA EQUIPE</span><h2>Da venda ao documento fiscal</h2><ol className="fiscal-steps">{[
      ['Confira a venda de balcão', 'Revise cliente, itens, pagamento e total. Use o painel para vendas que ainda não têm nota.'],
      ['Prepare a nota no painel', 'Escolha Nova nota de balcão. Preencha os dados e confira a revisão antes de emitir.'],
      ['Acompanhe o retorno', 'Atualize o histórico. Notas pendentes aguardam resposta; rejeitadas precisam de revisão do motivo.'],
      ['Disponibilize os documentos', 'Baixe o PDF para o cliente e o XML para a contabilidade. Confira a nota antes de compartilhar.'],
    ].map(([title, body], i) => <li key={title}><span>0{i + 1}</span><div><strong>{title}</strong><p>{body}</p></div></li>)}</ol><button type="button" onClick={() => setSection('balcao')}>Nova nota de balcão <FaArrowRight /></button></article><article className="fiscal-box"><span className="fiscal-eyebrow">DÚVIDAS FREQUENTES</span><h2>Orientações para o dia a dia</h2>{[
      ['E as vendas do Asaas?', 'Elas seguem com a emissão do Asaas. Não emita uma segunda nota para a mesma venda por aqui.'],
      ['Onde emitir notas de produtos e consumo?', 'Use Emissão manual para NFC-e, NF-e e NFS-e de balcão. O retorno do emissor e os documentos ficam em Acompanhamento.'],
      ['O que fazer com uma nota rejeitada?', 'Leia o motivo no histórico e confira os dados fiscais. Resolva a causa com a contabilidade antes de tentar emitir novamente.'],
      ['Como cancelar ou corrigir uma nota?', 'Consulte o documento no Notas Dev e siga as opções disponíveis. Confira as regras e o prazo com a contabilidade.'],
      ['O CSV contém todas as notas?', 'O CSV contém somente as notas exibidas na página atual, respeitando os filtros e a busca. A busca por número ou tomador também se limita à página atual.'],
      ['O que confirmar com o contador?', 'Alíquota efetiva do Simples, códigos por atividade, retenções, tributos aproximados, IBS/CBS e o momento da emissão em antecipações e cancelamentos.'],
    ].map(([title, body]) => <details key={title}><summary>{title}</summary><p>{body}</p></details>)}<div className="fiscal-links"><a href="https://notas.dev/app/suporte" target="_blank" rel="noopener noreferrer">Suporte do emissor ↗</a></div></article></div>}
    <footer className="fiscal-page-footer"><span><FaShieldAlt /> Acesso exclusivo da administração</span><span>Emissão e custódia do A1 pelo Notas Dev</span></footer>
  </section>;
}
