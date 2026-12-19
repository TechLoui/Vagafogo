import { FiscalError, safeId, str } from './fiscalDocument';
import { centavosDaReserva } from './fiscalReservaPagamento';

type Perfil = 'trilha' | 'brunch';
type Parcelas = Record<Perfil, number>;
type Dados = FirebaseFirestore.DocumentData;
type Grupo = { tipo: string; refId: string; pacoteIds: string[]; participantesPorTipo: Record<string, number>; participantes?: number };
export const motivoComposicao = 'Os itens e as quantidades da reserva precisam fechar com o total pago. Confira a composição no cadastro da reserva.';
const invalidar = (): never => { throw new FiscalError(motivoComposicao); };
const idsValidos = (valores: unknown): string[] => Array.isArray(valores) ? valores.filter(safeId) : [];

export function perfisFiscaisReserva(nomes: string[]): Perfil[] {
  if (!nomes.length) throw new FiscalError('A reserva não tem os pacotes identificados. Confira seus itens antes de emitir.');
  return [...new Set(nomes.map((name): Perfil => {
    const nome = str(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    if (['brunch', 'brunch gastronomico'].includes(nome)) return 'brunch';
    if (['trilha', 'trilha vagafogo', 'trilha ecologica', 'trilha ecologica vagafogo'].includes(nome)) return 'trilha';
    throw new FiscalError('Há uma experiência sem classificação fiscal de reserva. Confira o pacote com a contabilidade.');
  }))];
}

function gruposDaReserva(reserva: Dados, pacoteIds: string[]): Grupo[] {
  if (Array.isArray(reserva.gruposParticipacao) && reserva.gruposParticipacao.length) return reserva.gruposParticipacao;
  if (!safeId(reserva.comboId)) return invalidar();
  return [{ tipo: 'combo', refId: reserva.comboId, pacoteIds, participantesPorTipo: reserva.participantesPorTipo, participantes: reserva.participantes }];
}

export function idsDaReserva(reserva: Dados) {
  const grupos = Array.isArray(reserva.gruposParticipacao) ? reserva.gruposParticipacao : [];
  return [...new Set([...idsValidos(reserva.pacoteIds), ...grupos.flatMap((grupo: Dados) => idsValidos(grupo?.pacoteIds))])];
}

function precoPorTipo(dados: Dados, tipo: string) {
  const preco = Number(dados.precosPorTipo?.[tipo]);
  if (!Number.isFinite(preco) || preco < 0) return invalidar();
  return Math.round(preco * 100);
}

export function ratearComposicao(total: number, grupos: Grupo[], pacotes: Map<string, Dados>, combos: Map<string, Dados>): Parcelas {
  const parcelas = { trilha: 0, brunch: 0 };
  const usados = new Set<string>();
  for (const grupo of grupos) {
    const ids = idsValidos(grupo?.pacoteIds);
    if (!ids.length || ids.length !== grupo.pacoteIds.length || new Set(ids).size !== ids.length || !ids.every(id => pacotes.has(id))) return invalidar();
    const combo = grupo.tipo === 'combo' ? combos.get(grupo.refId) : undefined;
    if (grupo.tipo === 'combo') {
      const idsCombo = idsValidos(combo?.pacoteIds);
      if (!combo || idsCombo.length !== ids.length || !ids.every(id => idsCombo.includes(id))) return invalidar();
    } else if (grupo.tipo !== 'pacote' || ids.length !== 1 || ids[0] !== grupo.refId) return invalidar();
    ids.forEach(id => usados.add(id));
    if (!grupo.participantesPorTipo || typeof grupo.participantesPorTipo !== 'object' || Array.isArray(grupo.participantesPorTipo)) return invalidar();
    const categorias = Object.entries(grupo.participantesPorTipo);
    if (!categorias.every(([tipo, quantidade]) => safeId(tipo) && Number.isSafeInteger(quantidade) && quantidade >= 0)) return invalidar();
    const quantidadeGrupo = categorias.reduce((soma, [, quantidade]) => soma + quantidade, 0);
    if (quantidadeGrupo <= 0 || (grupo.participantes !== undefined && quantidadeGrupo !== grupo.participantes)) return invalidar();
    for (const [tipo, quantidade] of categorias) {
      if (!quantidade) continue;
      const avulsos = { brunch: 0, trilha: 0 };
      for (const id of ids) {
        const pacote = pacotes.get(id)!;
        const [perfil] = perfisFiscaisReserva([pacote.nome]);
        avulsos[perfil] += precoPorTipo(pacote, tipo);
      }
      const avulso = avulsos.brunch + avulsos.trilha;
      let vendido = avulso;
      if (combo && Object.values(combo.precosPorTipo ?? {}).some(valor => Number(valor) > 0)) vendido = precoPorTipo(combo, tipo);
      else if (combo && centavosDaReserva(combo.preco)) vendido = centavosDaReserva(combo.preco);
      else if (combo) vendido = Math.round(avulso * (1 - Math.min(100, Math.max(0, Number(combo.desconto) || 0)) / 100));
      if (vendido > 0 && !avulso) return invalidar();
      const trilha = avulso ? Math.round(vendido * avulsos.trilha / avulso) : 0;
      parcelas.trilha += trilha * quantidade;
      parcelas.brunch += (vendido - trilha) * quantidade;
    }
  }
  if (usados.size !== pacotes.size || !parcelas.trilha || !parcelas.brunch || parcelas.trilha + parcelas.brunch !== total) return invalidar();
  return parcelas;
}

export async function resolverParcelasReserva(db: FirebaseFirestore.Firestore, reserva: Dados, total: number, congelado?: Parcelas) {
  if (congelado && Number.isSafeInteger(congelado.trilha) && Number.isSafeInteger(congelado.brunch)
    && congelado.trilha > 0 && congelado.brunch > 0 && congelado.trilha + congelado.brunch === total) return congelado;
  const pacoteIds = idsDaReserva(reserva);
  if (pacoteIds.length > 10) return invalidar();
  const documentos = pacoteIds.length ? await db.getAll(...pacoteIds.map(id => db.collection('pacotes').doc(id))) : [];
  const nomes = documentos.length ? documentos.map(doc => str(doc.get('nome'))) : [reserva.atividade || ''];
  const perfis = perfisFiscaisReserva(nomes);
  if (perfis.length === 1) return { trilha: perfis[0] === 'trilha' ? total : 0, brunch: perfis[0] === 'brunch' ? total : 0 };
  const grupos = gruposDaReserva(reserva, pacoteIds);
  if (grupos.length > 20 || grupos.some(grupo => !grupo || !safeId(grupo.refId))) return invalidar();
  const comboIds = [...new Set(grupos.filter(grupo => grupo.tipo === 'combo').map(grupo => grupo.refId))];
  const combos = comboIds.length ? await db.getAll(...comboIds.map(id => db.collection('combos').doc(id))) : [];
  return ratearComposicao(total, grupos, new Map(documentos.map(doc => [doc.id, doc.data() ?? {}])),
    new Map(combos.filter(doc => doc.exists).map(doc => [doc.id, doc.data() ?? {}])));
}

export const chaveComposicaoFiscal = (reserva: Dados) => JSON.stringify([
  reserva.comboId, reserva.pacoteIds, reserva.participantesPorTipo, reserva.participantes, reserva.gruposParticipacao?.map?.((grupo: Grupo) =>
    [grupo?.tipo, grupo?.refId, grupo?.pacoteIds, grupo?.participantesPorTipo, grupo?.participantes]),
]);

export async function guardarComposicaoFiscal(db: FirebaseFirestore.Firestore, id: string) {
  const reserva = (await db.collection('reservas').doc(id).get()).data();
  if (!reserva || idsDaReserva(reserva).length < 2) return;
  const parcelas = await resolverParcelasReserva(db, reserva, centavosDaReserva(reserva.valor));
  if (!parcelas.brunch || !parcelas.trilha) return;
  await db.collection('_fiscal_reserva_composicoes').doc(id).create({ chave: chaveComposicaoFiscal(reserva), parcelas });
}
