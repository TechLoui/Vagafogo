import { useEffect, useState } from 'react';
import type { FiscalRequest } from './FiscalBalcao';
import { FiscalGlyph, type FiscalArt } from './FiscalGlyph';
import { FiscalHeading } from './FiscalHeading';
import type { FiscalSection } from './FiscalPortalLayout';
import { FiscalIndicador, indicadores, type GrupoIndicador } from './FiscalIndicador';
import type { OperacaoFiscal } from './fiscalDocumentos';
import './fiscalDashboard.css';

type Dia = { data: string; autorizadas: number; emProcessamento: number; revisar: number };
type Resumo = { serie: Dia[]; modelos: { nfce: number; nfe: number; nfse: number }; centavosAutorizados: number; parcial: boolean };
const moeda = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const inteiro = new Intl.NumberFormat('pt-BR');
const diaMes = (data: string) => `${data.slice(8, 10)}/${data.slice(5, 7)}`;
const atalhos: { secao: FiscalSection; titulo: string; detalhe: string; icon: FiscalArt }[] = [
  { secao: 'acompanhamento', titulo: 'Acompanhar emissões', detalhe: 'Retornos, PDF e XML', icon: 'tracking' },
  { secao: 'reservas', titulo: 'Notas das reservas', detalhe: 'Pagamentos e agendamentos', icon: 'reservations' },
  { secao: 'rascunhos', titulo: 'Retomar rascunho', detalhe: 'Vendas salvas pela equipe', icon: 'draft' },
  { secao: 'historico', titulo: 'Histórico de serviços', detalhe: 'Consulta e exportação', icon: 'history' },
  { secao: 'configuracao', titulo: 'Configuração fiscal', detalhe: 'Emitente, regras e catálogo', icon: 'settings' },
];
const modelos = [{ id: 'nfce', label: 'NFC-e', title: 'Consumidor' }, { id: 'nfse', label: 'NFS-e', title: 'Serviço' }, { id: 'nfe', label: 'NF-e', title: 'Nota completa' }] as const;

export function FiscalDashboard({ request, expanded, reload, dias, setDias, navigate, abrirReserva, corrigirNota }: {
  request: FiscalRequest; expanded: boolean; reload: number; navigate: (section: FiscalSection) => void;
  dias: 7 | 30; setDias: (dias: 7 | 30) => void; abrirReserva: (id: string) => void;
  corrigirNota?: (nota: OperacaoFiscal) => void;
}) {
  const [resumo, setResumo] = useState<Resumo>();
  const [erro, setErro] = useState('');
  const [recarga, setRecarga] = useState(0);
  const [indicador, setIndicador] = useState<GrupoIndicador>();

  useEffect(() => {
    const fetchSignal = new AbortController();
    setErro('');
    void (async () => {
      try {
        const dados = await (await request(`emissao/resumo?dias=${dias}`, { signal: fetchSignal.signal })).json() as Resumo;
        if (!fetchSignal.signal.aborted) {
          if (!Array.isArray(dados.serie)) throw new Error('O resumo fiscal está indisponível.');
          setResumo(dados);
        }
      } catch (error) {
        if (!fetchSignal.signal.aborted) setErro(error instanceof Error ? error.message : 'O resumo fiscal está indisponível.');
      }
    })();
    return () => fetchSignal.abort();
  }, [request, dias, reload, recarga]);

  const maiorDia = Math.max(1, ...(resumo?.serie.map(dia => dia.autorizadas) ?? []));
  const totalModelos = resumo ? Object.values(resumo.modelos).reduce((total, valor) => total + valor, 0) : 0;

  return <div className="fiscal-dashboard">
    <section aria-labelledby="fiscal-shortcuts-title">
      <FiscalHeading icon="register" title="Acesso rápido" id="fiscal-shortcuts-title" />
      <div className="fiscal-dashboard-shortcuts" data-count={expanded ? 5 : 4}>
        {atalhos.filter(atalho => atalho.secao !== 'rascunhos' || expanded).map(({ secao, titulo, detalhe, icon }) =>
          <button key={secao} type="button" onClick={() => navigate(secao)}>
            <FiscalGlyph art={icon} className="fiscal-shortcut-art" />
            <span><strong>{titulo}</strong><small>{detalhe}</small></span>
            <FiscalGlyph art="forward" />
          </button>)}
      </div>
    </section>
    <section aria-labelledby="fiscal-dashboard-title" aria-busy={!resumo && !erro}>
      <FiscalHeading icon="chart" title="Emissões do painel" id="fiscal-dashboard-title" detail="Documentos de produção registrados no período."
        actions={<label className="fiscal-dashboard-period">Período<select value={dias} onChange={event => {
          setResumo(undefined);
          setDias(event.target.value === '30' ? 30 : 7);
        }}>
          <option value="7">Últimos 7 dias</option><option value="30">Últimos 30 dias</option>
        </select></label>} />
      {erro ? <div className="fiscal-box fiscal-dashboard-state" role="alert"><FiscalGlyph art="alert" /><p>{erro}</p><button type="button" onClick={() => setRecarga(value => value + 1)}>Tentar novamente</button></div>
        : !resumo ? <p className="fiscal-dashboard-loading" role="status">Consultando as emissões…</p> : <>
          {resumo.parcial && <p className="fiscal-notice">Exibindo até as 3.000 operações mais recentes no período.</p>}
          <div className="fiscal-dashboard-metrics" role="group" aria-label="Indicadores das emissões">
            {(Object.keys(indicadores) as GrupoIndicador[]).map(key => {
              const { label, icon, acao } = indicadores[key];
              const valor = key === 'valor' ? resumo.centavosAutorizados : resumo.serie.reduce((total, dia) => total + dia[key], 0);
              return <button key={key} type="button" data-kind={key} data-alerta={key === 'revisar' && valor > 0}
                aria-haspopup="dialog" onClick={() => setIndicador(key)}>
                <span className="fiscal-metric-label">{label}</span><FiscalGlyph art={icon} className="fiscal-metric-art" />
                <strong>{key === 'valor' ? moeda.format(valor / 100) : inteiro.format(valor)}</strong>
                <span className="fiscal-metric-action">{acao}<FiscalGlyph art="forward" /></span>
              </button>;
            })}
          </div>
          <div className="fiscal-dashboard-charts">
            <article className="fiscal-box fiscal-chart" aria-labelledby="fiscal-diario-title">
              <h3 id="fiscal-diario-title">Autorizações por dia</h3>
              {totalModelos > 0 ? <ol className="fiscal-day-chart" data-range={dias} aria-label="Quantidade autorizada por data">
                {resumo.serie.map(({ data, autorizadas }, indice) => <li key={data} title={`${diaMes(data)} · ${inteiro.format(autorizadas)} autorizadas`}>
                  <span className="fiscal-chart-value" aria-hidden="true">{autorizadas || ''}</span>
                  <div className="fiscal-chart-column" aria-hidden="true"><span style={{ height: `${autorizadas / maiorDia * 100}%` }} /></div>
                  <span className="fiscal-chart-date" aria-hidden="true">{dias === 7 || indice % 7 === 0 || indice === dias - 1 ? diaMes(data) : ''}</span>
                  <span className="fiscal-visually-hidden">{diaMes(data)}: {autorizadas} notas autorizadas</span>
                </li>)}
              </ol> : <p className="fiscal-chart-empty">Nenhuma nota autorizada neste período.</p>}
            </article>
            <article className="fiscal-box fiscal-chart" aria-labelledby="fiscal-modelos-title">
              <h3 id="fiscal-modelos-title">Autorizadas por modelo</h3>
              <dl className="fiscal-model-chart">{modelos.map(({ id, label, title }) => <div key={id} data-model={id}>
                <dt><strong>{label}</strong><span>{title}</span></dt><dd>{inteiro.format(resumo.modelos[id])}</dd>
                <div className="fiscal-model-track" aria-hidden="true"><span style={{ width: `${totalModelos ? resumo.modelos[id] / totalModelos * 100 : 0}%` }} /></div>
              </div>)}</dl>
            </article>
          </div>
        </>}
    </section>
    {indicador && <FiscalIndicador grupo={indicador} dias={dias} request={request} reload={reload}
      onClose={() => setIndicador(undefined)} onAtualizar={() => setRecarga(value => value + 1)}
      abrirReserva={abrirReserva} corrigirNota={corrigirNota} />}
  </div>;
}
