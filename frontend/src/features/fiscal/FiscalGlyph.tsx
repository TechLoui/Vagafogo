import { accessArt, draftArt, historyArt, issueArt, manualArt, profileArt, registerArt, reservationsArt, settingsArt, trackingArt } from './fiscalArtwork';
import sale from '../../assets/fiscal/acoes/venda.webp';
import identity from '../../assets/fiscal/acoes/identificacao.webp';
import review from '../../assets/fiscal/acoes/revisao.webp';
import basket from '../../assets/fiscal/acoes/cesta.webp';
import payment from '../../assets/fiscal/acoes/pagamento.webp';
import documents from '../../assets/fiscal/acoes/documentos.webp';
import security from '../../assets/fiscal/acoes/seguranca.webp';
import catalog from '../../assets/fiscal/acoes/catalogo.webp';
import print from '../../assets/fiscal/acoes/imprimir.webp';
import credits from '../../assets/fiscal/acoes/creditos.webp';
import connection from '../../assets/fiscal/acoes/conexao.webp';
import calendar from '../../assets/fiscal/acoes/data.webp';
import chart from '../../assets/fiscal/acoes/grafico.webp';
import search from '../../assets/fiscal/acoes/buscar.webp';
import download from '../../assets/fiscal/acoes/baixar.webp';
import refresh from '../../assets/fiscal/acoes/atualizar.webp';
import trash from '../../assets/fiscal/acoes/excluir.webp';
import filter from '../../assets/fiscal/acoes/filtrar.webp';
import approved from '../../assets/fiscal/acoes/aprovada.webp';
import alert from '../../assets/fiscal/acoes/atencao.webp';
import pending from '../../assets/fiscal/acoes/pendente.webp';
import rejected from '../../assets/fiscal/acoes/rejeitada.webp';
import xml from '../../assets/fiscal/acoes/xml.webp';
import pdf from '../../assets/fiscal/acoes/pdf.webp';
import sheet from '../../assets/fiscal/acoes/planilha.webp';
import edit from '../../assets/fiscal/acoes/editar.webp';
import add from '../../assets/fiscal/acoes/adicionar.webp';
import trail from '../../assets/fiscal/icone-trilha.webp';

const images = {
  access: accessArt, draft: draftArt, history: historyArt, issue: issueArt, manual: manualArt, profile: profileArt,
  register: registerArt, reservations: reservationsArt, settings: settingsArt, tracking: trackingArt,
  sale, identity, review, basket, payment, documents, security, catalog, print, credits, connection, calendar, chart,
  search, download, refresh, trash, filter, approved, alert, pending, rejected, xml, pdf, sheet, edit, add, trail,
};
const symbols = { back: '←', forward: '→', expand: '⌄', close: '×', exit: '↗' };

export type FiscalArt = keyof typeof images;
export function FiscalGlyph({ art, className = '' }: { art: FiscalArt | keyof typeof symbols; className?: string }) {
  const classes = `fiscal-glyph ${className}`.trim();
  if (art in images) return <img src={images[art as FiscalArt]} alt="" width="20" height="20" className={classes} />;
  return <span className={`${classes} fiscal-glyph-symbol`} aria-hidden="true">{symbols[art as keyof typeof symbols]}</span>;
}
