import { useEffect, useState } from 'react';
import { FaFileInvoiceDollar, FaSyncAlt, FaExternalLinkAlt } from 'react-icons/fa';
import { auth } from '../../../firebase';
import AdminSectionHeading from '../../components/AdminSectionHeading';
import './fiscal.css';

const BASE = import.meta.env.VITE_API_BASE ?? 'https://vagafogo-production.up.railway.app';
const statuses: Record<string, string> = { emitida: 'Autorizada', rejeitada: 'Rejeitada', pendente: 'Pendente', cancelada: 'Cancelada', erro: 'Erro' };
type Nota = { nota_id: number; status: string; nfse_numero?: string; tomador_razao?: string; competencia?: string; valor?: string; erro?: string };
type Prontidao = { pronto: boolean; itens: { id: string; estado: string; titulo: string; detalhe: string }[] };
type Certificado = { definido: boolean; validade: string | null; dias_restantes: number | null; status: string; cnpj?: string; razao_social?: string };
async function request(path: string) {
  const token = await auth.currentUser?.getIdToken();
  if (!token) throw new Error('Entre novamente no painel para consultar as notas.');
  const response = await fetch(`${BASE}/crm/fiscal/${path}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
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
  const [section, setSection] = useState<'resumo' | 'historico' | 'configuracao'>('resumo');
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
    setLoading(true); setError(''); setReady(null); setSaldo(null); setNotas([]); setCertificado(null); setConfig(null);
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
        if (results[0].status === 'fulfilled') setNotas(results[0].value.notas);
        if (results[1].status === 'fulfilled') setSaldo(results[1].value.notas_disponiveis);
        if (results[2]?.status === 'fulfilled') setReady(results[2].value.prontidao);
        if (results[3]?.status === 'fulfilled') setCertificado(results[3].value.certificado);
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
  return <section className="admin-tab-content fiscal">
    <AdminSectionHeading title="Notas fiscais" icon={FaFileInvoiceDollar} />
    <div className="fiscal-toolbar"><p>Acompanhe as notas de serviço e a preparação fiscal da Vagafogo.</p><button type="button" onClick={() => setReload(v => v + 1)} disabled={loading}><FaSyncAlt /> Atualizar</button><a className="fiscal-primary" href="https://notas.dev/app/avulsa" target="_blank" rel="noopener noreferrer">Preparar nota no emissor <FaExternalLinkAlt /></a></div>
    <nav className="fiscal-tabs" aria-label="Seções de notas fiscais">{([['resumo', 'Visão geral'], ['historico', 'Histórico e documentos'], ['configuracao', 'Configuração fiscal']] as const).map(([id, label]) => <button key={id} type="button" aria-current={section === id ? 'page' : undefined} onClick={() => setSection(id)}>{label}</button>)}</nav>
    {error && <p role="alert" className="fiscal-alert">{error}</p>}
    {loading ? <p role="status">Consultando integração fiscal…</p> : config && <>
      {section !== 'historico' && <div className="fiscal-cards"><article><span>Conexão com o emissor</span><strong>{!config.configurado ? 'Aguardando configuração' : saldo !== null ? 'Conexão verificada' : 'Verificação indisponível'}</strong><small>{config.configurado ? (config.ambiente === 'teste' ? 'Teste · sem valor fiscal' : 'Ambiente de produção') : 'Credencial pendente no servidor'}</small></article><article><span>Certificado A1</span><strong>{certificado ? (certificado.definido ? certificado.status === 'vencido' ? 'Vencido' : 'Cadastrado' : 'Aguardando envio') : config.ambiente === 'teste' ? 'Dispensado no teste' : 'Não consultado'}</strong>{certificado?.validade && <small>Validade: {Number.isNaN(Date.parse(certificado.validade)) ? certificado.validade : new Date(certificado.validade).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}{certificado.dias_restantes !== null ? ` · ${certificado.dias_restantes} dias restantes` : ''}</small>}<a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Gerenciar certificado</a></article><article><span>Créditos disponíveis</span><strong>{saldo ?? '—'}</strong><a href="https://notas.dev/app/pagamentos" target="_blank" rel="noopener noreferrer">Gerenciar créditos</a></article></div>}
      {!config.configurado && <div className="fiscal-box"><h3>Conecte o Notas Dev</h3><p>A conexão precisa ser ativada no servidor para consultar notas, certificado e saldo aqui.</p><p>Conclua o cadastro fiscal e o certificado A1 no emissor.</p><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Configurar certificado A1 ↗</a></div>}
      {section !== 'historico' && ready && <div className="fiscal-box"><h3>{ready.pronto ? 'Empresa pronta para emitir' : 'Preparação para emissão'}</h3><ul>{ready.itens.map(item => <li key={item.id}><span className={`fiscal-badge fiscal-badge--${item.estado}`}>{item.estado === 'ok' ? 'Concluído' : item.estado === 'falta' ? 'Pendente' : 'Atenção'}</span><div><strong>{item.titulo}</strong><p>{item.detalhe}</p></div></li>)}</ul><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Revisar dados de emissão ↗</a></div>}
    </>}
    {section === 'configuracao' && <div className="fiscal-box"><h3>Cadastro e orientação da contabilidade</h3>{certificado?.razao_social && <p><strong>{certificado.razao_social}</strong>{certificado.cnpj ? ` · CNPJ ${certificado.cnpj}` : ''}</p>}<p>Confirme os códigos de serviço, inscrição municipal, regime tributário, alíquotas e retenções com a contabilidade antes de emitir.</p><div className="fiscal-links"><a href="https://notas.dev/app/configuracoes" target="_blank" rel="noopener noreferrer">Dados de emissão ↗</a><a href="https://notas.dev/app/certificado" target="_blank" rel="noopener noreferrer">Certificado A1 ↗</a><a href="https://notas.dev/app/emitente" target="_blank" rel="noopener noreferrer">Cadastro para notas de produtos ↗</a></div><p className="fiscal-help">As notas de produtos são gerenciadas separadamente no emissor. O histórico desta aba é de NFS-e. As notas não são emitidas automaticamente pelo pagamento da reserva.</p></div>}
    {section !== 'configuracao' && <div className="fiscal-box"><h3>{section === 'resumo' ? 'Notas da consulta atual' : 'Histórico de notas'}</h3><div className="fiscal-filters"><label>Situação<select value={status} onChange={e => { setStatus(e.target.value); setOffset(0); }}><option value="">Todas</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label>Competência<input type="month" value={mes} onChange={e => { setMes(e.target.value); setOffset(0); }} /></label><button type="button" onClick={() => { setMes(''); setStatus(''); setOffset(0); }}>Limpar filtros</button></div>
      <div className="fiscal-table"><table><thead><tr><th>Nota</th><th>Tomador</th><th>Competência</th><th>Valor</th><th>Situação</th><th>Documentos</th></tr></thead><tbody>{notas.map(n => <tr key={n.nota_id}><td>{n.nfse_numero || `#${n.nota_id}`}</td><td>{n.tomador_razao || 'Não identificado'}</td><td>{n.competencia || '—'}</td><td>{n.valor != null && Number.isFinite(Number(n.valor)) ? money(Number(n.valor)) : '—'}</td><td><span className={`fiscal-badge fiscal-badge--${n.status}`}>{statuses[n.status] || n.status}</span>{n.erro && <p>{n.erro}</p>}</td><td>{['emitida', 'cancelada'].includes(n.status) ? <div className="fiscal-docs"><button disabled={download} onClick={() => void baixar(n.nota_id, 'danfse')}>PDF</button><button disabled={download} onClick={() => void baixar(n.nota_id, 'xml')}>XML</button></div> : '—'}</td></tr>)}</tbody></table></div>
      {!loading && notas.length === 0 && <p>{!config?.configurado ? 'O histórico aparecerá após conectar o emissor.' : error ? 'Histórico indisponível. Tente atualizar.' : 'Nenhuma nota encontrada para os filtros selecionados.'}</p>}
      <div className="fiscal-pagination"><button disabled={loading || offset === 0} onClick={() => setOffset(v => Math.max(0, v - 20))}>Anterior</button><span>Página {offset / 20 + 1}</span><button disabled={loading || notas.length < 20} onClick={() => setOffset(v => v + 20)}>Próxima</button></div>
    </div>}
  </section>;
}
