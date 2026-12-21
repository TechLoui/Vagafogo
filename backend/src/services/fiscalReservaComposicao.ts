import { FiscalError, safeId, str } from './fiscalDocument';
import { centavosDaReserva } from './fiscalReservaPagamento';

type Perfil = 'trilha' | 'brunch';
type ItemBrunch = { quantidade: number; centavos: number };
type Parcelas = Record<Perfil, number> & { itensBrunch?: ItemBrunch[] };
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
  if (safeId(reserva.comboId)) return [{ tipo: 'combo', refId: reserva.comboId, pacoteIds,
    participantesPorTipo: reserva.participantesPorTipo, participantes: reserva.participantes }];
  if (pacoteIds.length !== 1) return invalidar();
  return [{ tipo: 'pacote', refId: pacoteIds[0], pacoteIds, participantesPorTipo: reserva.participantesPorTipo ?? categoriasLegadas(reserva),
    participantes: reserva.participantes }];
}

const categoriasLegadas = (reserva: Dados) => ({ adulto: reserva.adultos ?? 0, bariatrica: reserva.bariatrica ?? 0,
  crianca: reserva.criancas ?? 0, naoPagante: reserva.naoPagante ?? 0 });

export function idsDaReserva(reserva: Dados) {
  const grupos = Array.isArray(reserva.gruposParticipacao) ? reserva.gruposParticipacao : [];
  return [...new Set([...idsValidos(reserva.pacoteIds), ...grupos.flatMap((grupo: Dados) => idsValidos(grupo?.pacoteIds))])];
}

function precoPorTipo(dados: Dados, tipo: string) {
  const legado = tipo === 'adulto' ? dados.precoAdulto : tipo === 'crianca' ? dados.precoCrianca
    : tipo === 'bariatrica' ? dados.precoBariatrica ?? dados.precoAdulto : tipo === 'naoPagante' ? 0 : undefined;
  const preco = Number(dados.precosPorTipo?.[tipo] ?? legado);
  if (!Number.isFinite(preco) || preco < 0) return invalidar();
  return Math.round(preco * 100);
}

export function itensFiscaisBrunch(parcelas: Parcelas) {
  const itens = parcelas.itensBrunch;
  if (!Array.isArray(itens) || !itens.length || itens.length > 30 || !itens.every(item => item
    && Number.isSafeInteger(item.quantidade) && item.quantidade >= 1 && item.quantidade <= 9999
    && Number.isSafeInteger(item.centavos) && item.centavos > 0)
    || itens.reduce((soma, item) => soma + item.quantidade * item.centavos, 0) !== parcelas.brunch) return invalidar();
  return itens;
}

export function ratearComposicao(total: number, grupos: Grupo[], pacotes: Map<string, Dados>, combos: Map<string, Dados>): Parcelas {
  const parcelas: Parcelas = { trilha: 0, brunch: 0 };
  const brunchPorPreco = new Map<number, number>();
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
      const brunch = vendido - trilha;
      parcelas.trilha += trilha * quantidade;
      parcelas.brunch += brunch * quantidade;
      if (brunch > 0) brunchPorPreco.set(brunch, (brunchPorPreco.get(brunch) ?? 0) + quantidade);
    }
  }
  if (usados.size !== pacotes.size || parcelas.trilha + parcelas.brunch !== total) return invalidar();
  if (parcelas.brunch) {
    parcelas.itensBrunch = [...brunchPorPreco].sort(([a], [b]) => b - a).map(([centavos, quantidade]) => ({ quantidade, centavos }));
    itensFiscaisBrunch(parcelas);
  }
  return parcelas;
}

function brunchLegado(reserva: Dados, total: number): Parcelas {
  const categorias = categoriasLegadas(reserva);
  if (reserva.participantesPorTipo || Object.values(categorias).some(qtd => !Number.isSafeInteger(qtd) || qtd < 0)) return invalidar();
  const pagantes = [categorias.adulto, categorias.bariatrica, categorias.crianca].filter(qtd => qtd > 0);
  const [quantidade] = pagantes;
  if (pagantes.length !== 1 || (reserva.participantes !== undefined && quantidade + categorias.naoPagante !== reserva.participantes)
    || total % quantidade !== 0) return invalidar();
  const parcelas = { trilha: 0, brunch: total, itensBrunch: [{ quantidade, centavos: total / quantidade }] };
  itensFiscaisBrunch(parcelas);
  return parcelas;
}

export async function resolverParcelasReserva(db: FirebaseFirestore.Firestore, reserva: Dados, total: number, congelado?: Parcelas) {
  const parcelasCongeladas = congelado && Number.isSafeInteger(congelado.trilha) && Number.isSafeInteger(congelado.brunch)
    && congelado.trilha >= 0 && congelado.brunch > 0 && congelado.trilha + congelado.brunch === total ? congelado : undefined;
  if (parcelasCongeladas?.itensBrunch) {
    itensFiscaisBrunch(parcelasCongeladas);
    return parcelasCongeladas;
  }
  const pacoteIds = idsDaReserva(reserva);
  if (pacoteIds.length > 10) return invalidar();
  const documentos = pacoteIds.length ? await db.getAll(...pacoteIds.map(id => db.collection('pacotes').doc(id))) : [];
  const nomes = documentos.length ? documentos.map(doc => str(doc.get('nome'))) : [reserva.atividade || ''];
  const perfis = perfisFiscaisReserva(nomes);
  if (perfis.length === 1 && perfis[0] === 'trilha') return { trilha: total, brunch: 0 };
  if (!pacoteIds.length) return brunchLegado(reserva, total);
  const grupos = gruposDaReserva(reserva, pacoteIds);
  if (grupos.length > 20 || grupos.some(grupo => !grupo || !safeId(grupo.refId))) return invalidar();
  const comboIds = [...new Set(grupos.filter(grupo => grupo.tipo === 'combo').map(grupo => grupo.refId))];
  const combos = comboIds.length ? await db.getAll(...comboIds.map(id => db.collection('combos').doc(id))) : [];
  const parcelas = ratearComposicao(total, grupos, new Map(documentos.map(doc => [doc.id, doc.data() ?? {}])),
    new Map(combos.filter(doc => doc.exists).map(doc => [doc.id, doc.data() ?? {}])));
  if (!parcelas.brunch || (perfis.includes('trilha') && !parcelas.trilha)
    || (parcelasCongeladas && parcelas.trilha !== parcelasCongeladas.trilha)) return invalidar();
  return parcelas;
}

export const chaveComposicaoFiscal = (reserva: Dados) => JSON.stringify([
  reserva.comboId, reserva.pacoteIds, reserva.participantesPorTipo, reserva.participantes, reserva.gruposParticipacao?.map?.((grupo: Grupo) =>
    [grupo?.tipo, grupo?.refId, grupo?.pacoteIds, grupo?.participantesPorTipo, grupo?.participantes]),
  ...(!reserva.participantesPorTipo && !reserva.gruposParticipacao?.length ? [categoriasLegadas(reserva)] : []),
]);

export async function guardarComposicaoFiscal(db: FirebaseFirestore.Firestore, id: string) {
  const reserva = (await db.collection('reservas').doc(id).get()).data();
  if (!reserva) return;
  const parcelas = await resolverParcelasReserva(db, reserva, centavosDaReserva(reserva.valor));
  if (!parcelas.brunch) return;
  await db.collection('_fiscal_reserva_composicoes').doc(id).create({ chave: chaveComposicaoFiscal(reserva), parcelas });
}
