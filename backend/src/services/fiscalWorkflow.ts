import { createHash, randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { obterFirestoreAdmin } from './firebaseAdmin';
import { consultarNotasDev, seriesProducaoNotasDev } from './notasDev';
import { chaveAgendaFiscal, diaDaAgendaFiscal } from './fiscalReservaAgenda';
import { Ambiente, configInicial, FiscalDoc, FiscalError, Modelo, montarDocumento, Preferencias, resource, safeId, str } from './fiscalDocument';
import { conferirVersaoRascunho, fiscalDraftRef, lerReferenciaRascunho, type DraftLink } from './fiscalDrafts';
import { verificarPagamentoReserva } from './fiscalReservaPagamento';
import { formaCaixaValida, prepararDocumentosCaixaTeste } from './fiscalCaixa';

const FILA = '_fiscal_operacoes';
const CONFIG = '_fiscal_config';
const RASCUNHOS = '_fiscal_previa';
const VENDAS_CAIXA = '_fiscal_caixa';
const LEASE = 90_000;
const INTERVAL = 30_000;
const motivoSaldoInsuficiente = 'Saldo insuficiente no Notas Dev.';
const motivoRegrasAlteradas = 'As regras mudaram após a revisão. Prepare novamente a nota com a mesma referência.';
export const esperaSaldoFiscal = 5 * 60_000;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const dbFiscal = () => {
  const db = obterFirestoreAdmin();
  if (!db) throw new FiscalError('O armazenamento fiscal está indisponível.', 503);
  return db;
};
export const configRef = (db: FirebaseFirestore.Firestore) => db.collection(CONFIG).doc('regras');
export const lerConfig = (data?: FirebaseFirestore.DocumentData): Preferencias => ({
  trilha: { ...configInicial.trilha, ...data?.trilha }, brunch: { ...configInicial.brunch, ...data?.brunch },
});
export const configFiscal = async () => lerConfig((await configRef(dbFiscal()).get()).data());
export const versaoConfigFiscal = (config: Preferencias) => hash(config);
const operacaoPorVenda = (referencia: string) => `venda-${hash(referencia).slice(0, 40)}`;
const partesReferenciaPdv = (referencia = '') => /^PDV-([\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12})-(NFSE|NFCE|NFE)$/i.exec(referencia);
export const referenciaFiscalReserva = (id: string, modelo: Modelo) => `RESERVA-${id.toUpperCase()}-${modelo === 'nfse' ? 'TRILHA' : 'BRUNCH'}`;
const time = (value: unknown) => value instanceof Date ? value.getTime()
  : value && typeof (value as { toMillis?: unknown }).toMillis === 'function' ? (value as FirebaseFirestore.Timestamp).toMillis()
  : 0;

const json = async (path: string) => {
  const r = await consultarNotasDev(path);
  if (!r.ok) throw new FiscalError('Não foi possível consultar o cadastro no Notas Dev. Confira a conexão e as permissões da chave.', r.status >= 500 ? 503 : 409);
  return r.json();
};
export class SaldoFiscalInsuficiente extends FiscalError {
  constructor() { super(motivoSaldoInsuficiente, 409); }
}

export async function prontidaoDocumento(modelo: Modelo, ambiente: Ambiente) {
  const key = process.env.NOTAS_DEV_API_KEY?.trim();
  if (!key || !process.env.NOTAS_DEV_EMPRESA_ID?.trim()) throw new FiscalError('Conecte o Notas Dev no servidor antes de enviar.', 409);
  const teste = key.startsWith('nmcp_test_');
  if (teste && (ambiente === 'producao' || modelo !== 'nfse')) throw new FiscalError('Esta operação precisa da chave normal do Notas Dev.', 409);
  if (teste) return;
  const checks = await Promise.all([
    json('/certificado'),
    ambiente === 'producao' ? json('/saldo') : null,
    modelo === 'nfse' ? (ambiente === 'producao' ? json('/prontidao') : null) : json('/emitente'),
  ]);
  const certificado = checks[0]?.certificado;
  if (!certificado?.definido || !['ok', 'atencao'].includes(certificado.status)) {
    throw new FiscalError('Cadastre um certificado A1 válido no Notas Dev.', 409);
  }
  if (ambiente === 'producao' && !(Number(checks[1]?.notas_disponiveis) > 0)) throw new SaldoFiscalInsuficiente();
  if (modelo === 'nfse' && ambiente === 'producao' && checks[2]?.prontidao?.pronto !== true) {
    throw new FiscalError('Conclua o checklist de serviços no Notas Dev.', 409);
  }
  if (modelo !== 'nfse') {
    const emitente = checks[2]?.emitente;
    if (!emitente?.ie || emitente.uf !== 'GO' || String(emitente.crt) !== '1') {
      throw new FiscalError('Configure a inscrição estadual e valide o regime do emitente de Goiás no Notas Dev.', 409);
    }
    if (modelo === 'nfce' && (ambiente === 'producao' ? !emitente.csc_definido : !emitente.csc_homologacao_definido)) {
      throw new FiscalError(`Configure o CSC de ${ambiente === 'producao' ? 'produção' : 'homologação'} no Notas Dev.`, 409);
    }
    if (!emitente.tipos_disponiveis?.includes(modelo)) throw new FiscalError('Esse modelo não está habilitado na conta do Notas Dev.', 409);
    if (ambiente === 'producao') {
      const series = seriesProducaoNotasDev(emitente.series).filter(s => s.modelo === modelo);
      if (series.length !== 1) throw new FiscalError('Configure no Notas Dev uma série exclusiva de produção para este modelo, com numeração separada do CPlug.', 409);
      return Number(series[0].serie);
    }
  }
}

type Operacao = {
  referenciaVenda?: string; ambiente: Ambiente; estado: string;
  modelo?: Modelo; centavos: number; doc?: FiscalDoc; notaId?: string;
  criadoEm: number; atualizadoEm: number; enviadoEm?: number; tentativas: number; motivo?: string; lease?: string; criadoPor?: string;
  submissao: string; versao: string; rejeicoes?: { notaId: string; motivo: string; atualizadoEm: number }[];
  reservaId?: string; pagamentoId?: string; reservaCentavos?: number; agendaChave?: string; visitaEm?: number;
};
export function operacaoPublica(snap: FirebaseFirestore.DocumentSnapshot) {
  const d = snap.data() as Operacao | undefined;
  if (!d) throw new FiscalError('Operação não encontrada.', 404);
  return { id: snap.id, ambiente: d.ambiente, estado: d.estado,
    modelo: d.modelo, centavos: d.centavos, notaId: d.notaId, atualizadoEm: d.atualizadoEm, referenciaVenda: d.referenciaVenda,
    motivo: d.estado === 'falhou' && d.motivo === motivoRegrasAlteradas && partesReferenciaPdv(d.referenciaVenda)
      ? 'A nota parou antes do envio ao Notas Dev. Em Precisam de atenção, use Corrigir nota e confira os itens da venda original.' : d.motivo,
    reservaId: d.reservaId };
}

export function operacoesDaReserva(db: FirebaseFirestore.Firestore, id: string, documentos: FiscalDoc[], config: Preferencias, pagamento: { id: string; centavos: number }) {
  const now = Date.now();
  return documentos.map(doc => {
    const referenciaVenda = referenciaFiscalReserva(id, doc.modelo);
    const ref = db.collection(FILA).doc(operacaoPorVenda(referenciaVenda));
    const dados = { doc, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos, estado: 'pronto',
      reservaId: id, pagamentoId: pagamento.id, reservaCentavos: pagamento.centavos, referenciaVenda, criadoEm: now, atualizadoEm: now, proxima: now, tentativas: 0,
      criadoPor: 'automacao-reservas', submissao: ref.id, versao: versaoConfigFiscal(config) };
    return { ref, dados };
  });
}

export function enfileirarDocumentosPdv(tx: FirebaseFirestore.Transaction, db: FirebaseFirestore.Firestore, referencia: string,
  documentos: FiscalDoc[], uid: string, versao: string) {
  const agora = Date.now();
  return documentos.map(doc => {
    const referenciaVenda = `${referencia}-${doc.modelo.toUpperCase()}`;
    const ref = db.collection(FILA).doc(operacaoPorVenda(referenciaVenda));
    tx.create(ref, { doc, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos, estado: 'pronto', criadoEm: agora,
      atualizadoEm: agora, proxima: agora, tentativas: 0, criadoPor: uid, referenciaVenda, submissao: ref.id, versao });
    return ref.id;
  });
}

export async function operacoesDoPdv(db: FirebaseFirestore.Firestore, ids: string[]) {
  if (!ids.length) return [];
  return (await db.getAll(...ids.map(id => db.collection(FILA).doc(id)))).filter(doc => doc.exists).map(operacaoPublica);
}

export function podeCorrigirPresencaReserva(nota: FirebaseFirestore.DocumentData | undefined, reservaId: string, pagamentoId: string, centavos: number) {
  return nota?.reservaId === reservaId && nota.pagamentoId === pagamentoId && nota.modelo === 'nfce' && nota.centavos === centavos
    && nota.ambiente === 'producao' && ['rejeitada', 'falhou'].includes(nota.estado) && !nota.lease
    && /\b717\b/.test(nota.motivo ?? '');
}

export function podeRetomarSaldoReserva(nota: FirebaseFirestore.DocumentData | undefined, reservaId: string, pagamentoId: string) {
  return nota?.reservaId === reservaId && nota.pagamentoId === pagamentoId && nota.ambiente === 'producao'
    && nota.motivo === motivoSaldoInsuficiente && !nota.notaId && !nota.lease && !!nota.submissao
    && (nota.estado === 'rejeitada' && nota.tentativas === 1 && Number.isFinite(nota.enviadoEm)
      || nota.estado === 'falhou' && !nota.enviadoEm);
}

export async function criarPrevia(raw: Record<string, unknown>, uid: string) {
  const db = dbFiscal(), config = await configFiscal();
  const rascunho = lerReferenciaRascunho(raw.rascunho);
  if (rascunho) conferirVersaoRascunho((await fiscalDraftRef(db, rascunho.id).get()).data(), rascunho.versao);
  if (raw.ambiente === 'producao' && raw.vendaAvulsaConferida !== true) {
    throw new FiscalError('Confirme que é uma venda de balcão ainda sem nota no Asaas, CPlug ou outro emissor.');
  }
  const digitada = str(raw.referenciaVenda, 90).toUpperCase();
  const pdv = partesReferenciaPdv(digitada);
  const refVenda = pdv ? `PDV-${pdv[1].toLowerCase()}-${pdv[2]}` : digitada;
  if (raw.ambiente === 'producao' && (!/^[A-Z0-9][A-Z0-9_.-]{1,79}$/.test(digitada) || /^\d{13,19}$/.test(digitada))) {
    throw new FiscalError('Informe uma referência única da venda, como o número do pedido. Use letras, números, ponto, traço ou sublinhado.');
  }
  const idVenda = refVenda && raw.ambiente === 'producao' ? operacaoPorVenda(refVenda) : '';
  const existing = idVenda ? (await db.collection(FILA).doc(idVenda).get()).data() : null;
  if (existing && !['falhou', 'rejeitada'].includes(existing.estado)) {
    throw new FiscalError('Já existe uma operação para essa referência de venda. Consulte Acompanhamento. Para outra venda, use a referência da nova comanda.', 409);
  }
  const doc = montarDocumento(raw, config, existing?.reservaId ? 2 : 1);
  if (pdv && idVenda) {
    const venda = (await db.collection('_fiscal_pdv_vendas').doc(pdv[1].toLowerCase()).get()).data();
    const duplicada = digitada !== refVenda && (await db.collection(FILA).doc(operacaoPorVenda(digitada)).get()).exists;
    conferirCorrecaoPdv(venda, existing, idVenda, doc, duplicada);
  }
  if (existing?.reservaId && (doc.modelo !== existing.modelo || doc.centavos !== existing.centavos)) {
    throw new FiscalError('A correção deve manter o modelo e o valor registrados para este documento da reserva.', 409);
  }
  if (doc.ambiente === 'producao') {
    const serie = await prontidaoDocumento(doc.modelo, doc.ambiente);
    if (serie !== undefined) doc.payload.serie = serie;
  }
  const token = randomUUID();
  const expiraEm = new Date(Date.now() + 20 * 60_000);
  await db.collection(RASCUNHOS).doc(token).create({ uid, doc, idVenda, refVenda, expiraEm, versao: versaoConfigFiscal(config), ...(rascunho ? { rascunho } : {}) });
  return { token, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos,
    descricao: str(raw.descricao) || (Array.isArray(raw.itens) ? raw.itens.map(i => str(i?.descricao)).join(', ').slice(0, 180) : ''),
    ...(idVenda ? { referenciaVenda: refVenda } : {}) };
}

function conferirCorrecaoPdv(venda: FirebaseFirestore.DocumentData | undefined, operacao: FirebaseFirestore.DocumentData | null | undefined,
  id: string, doc: FiscalDoc, duplicada: boolean) {
  if (duplicada) throw new FiscalError('Há outra operação fiscal com a referência do Caixa. Confira Acompanhamento antes de corrigir.', 409);
  if (venda?.estado !== 'pago' || !venda.operacoes?.includes(id) || operacao?.estado !== 'falhou' || operacao.notaId || operacao.enviadoEm || operacao.lease) {
    throw new FiscalError('A correção do Caixa exige uma venda paga e uma tentativa interrompida antes do envio.', 409);
  }
  if (doc.modelo !== operacao.modelo || doc.centavos !== operacao.centavos) {
    throw new FiscalError('Mantenha o modelo e o valor registrados na nota original do Caixa.', 409);
  }
  const pagamentos = doc.payload.pagamentos as { forma: string; cartao?: { integracao: number } }[] | undefined;
  if (pagamentos && (pagamentos[0].forma !== venda.meio || (venda.meio === 'pix' && pagamentos[0].cartao?.integracao !== 1))) {
    throw new FiscalError('Mantenha a forma de pagamento original do Caixa e o vínculo do Pix quando aplicável.', 409);
  }
}

export async function confirmarPrevia(token: string, uid: string, podeEmitirOficial = true) {
  const db = dbFiscal(), prev = db.collection(RASCUNHOS).doc(token);
  return db.runTransaction(async tx => {
    const draft = (await tx.get(prev)).data();
    if (!draft || draft.tipo === 'caixa_teste' || draft.uid !== uid || time(draft.expiraEm) <= Date.now()) throw new FiscalError('A revisão expirou. Refazer a prévia.', 409);
    if (draft.operacaoId) return draft.operacaoId as string;
    const doc = draft.doc as FiscalDoc;
    if (doc.ambiente === 'producao' && !podeEmitirOficial) throw new FiscalError('Um administrador precisa confirmar a nota oficial.', 403);
    const c = lerConfig((await tx.get(configRef(db))).data());
    if (draft.versao !== versaoConfigFiscal(c)) throw new FiscalError('A configuração mudou. Revise a nota novamente.', 409);
    const ref = db.collection(FILA).doc(draft.idVenda || `manual-${token}`);
    const existing = (await tx.get(ref)).data() as Operacao | undefined;
    if (existing && !['falhou', 'rejeitada'].includes(existing.estado)) throw new FiscalError('Já existe uma operação fiscal para esta venda.', 409);
    const pdv = draft.idVenda && partesReferenciaPdv(draft.refVenda);
    if (pdv) {
      const maiuscula = draft.refVenda.toUpperCase();
      if (draft.refVenda !== `PDV-${pdv[1].toLowerCase()}-${pdv[2].toUpperCase()}`) {
        throw new FiscalError('Prepare novamente a correção pela venda original do Caixa.', 409);
      }
      const venda = (await tx.get(db.collection('_fiscal_pdv_vendas').doc(pdv[1].toLowerCase()))).data();
      const duplicada = maiuscula !== draft.refVenda && (await tx.get(db.collection(FILA).doc(operacaoPorVenda(maiuscula)))).exists;
      conferirCorrecaoPdv(venda, existing, ref.id, doc, duplicada);
    }
    const rascunho = draft.rascunho as DraftLink | undefined;
    const rascunhoRef = rascunho ? fiscalDraftRef(db, rascunho.id) : null;
    if (rascunho && rascunhoRef) conferirVersaoRascunho((await tx.get(rascunhoRef)).data(), rascunho.versao);
    const now = Date.now();
    tx.set(ref, { doc, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos,
      estado: 'pronto', criadoEm: existing?.criadoEm || now, atualizadoEm: now, proxima: now, tentativas: 0,
      criadoPor: uid, referenciaVenda: draft.refVenda || '', submissao: token, versao: draft.versao,
      ...(existing?.reservaId && existing.pagamentoId ? { reservaId: existing.reservaId, pagamentoId: existing.pagamentoId, reservaCentavos: existing.reservaCentavos } : {}),
      rejeicoes: existing?.estado === 'rejeitada' ? [...(existing.rejeicoes || []), {
        notaId: existing.notaId || '', motivo: existing.motivo || '', atualizadoEm: existing.atualizadoEm,
      }].slice(-10) : existing?.rejeicoes || [] });
    tx.update(prev, { operacaoId: ref.id, doc: FieldValue.delete() });
    if (rascunhoRef && doc.ambiente === 'producao') tx.delete(rascunhoRef);
    return ref.id;
  });
}

export async function criarPreviaCaixaTeste(raw: Record<string, unknown>, uid: string) {
  const { vendaId, forma } = raw;
  if (!safeId(vendaId) || !/^[a-f0-9-]{36}$/.test(vendaId) || !formaCaixaValida(forma) || raw.ambiente === 'producao') {
    throw new FiscalError('Informe uma venda e uma forma de pagamento de homologação.');
  }
  const db = dbFiscal();
  const [config, catalogo] = await Promise.all([configFiscal(), db.collection(CONFIG).doc('catalogo').get()]);
  const itens = catalogo.get('itens');
  const autorizacao = `TESTE-${vendaId.replace(/-/g, '').slice(0, 22).toUpperCase()}`;
  const { documentos, centavos } = prepararDocumentosCaixaTeste(raw.itens, Array.isArray(itens) ? itens.filter(item => item.ativo !== false) : [],
    { forma, autorizacao, cnpj: '11222333000181' }, config);
  const token = randomUUID();
  await db.collection(RASCUNHOS).doc(token).create({ tipo: 'caixa_teste', uid, vendaId, forma, autorizacao, documentos, centavos,
    expiraEm: new Date(Date.now() + 20 * 60_000), versao: versaoConfigFiscal(config) });
  return { token, centavos, documentos: documentos.map(({ modelo, centavos }) => ({ modelo, centavos })) };
}

export async function confirmarCaixaTeste(token: string, uid: string, resultado: 'aprovado' | 'recusado') {
  const db = dbFiscal();
  const previaRef = db.collection(RASCUNHOS).doc(token);
  if (resultado === 'aprovado') {
    const previa = (await previaRef.get()).data();
    if (!previa || previa.tipo !== 'caixa_teste' || previa.uid !== uid) throw new FiscalError('Abra uma revisão de caixa válida.', 409);
    const venda = await db.collection(VENDAS_CAIXA).doc(previa.vendaId).get();
    if (!venda.exists && time(previa.expiraEm) > Date.now()) await prontidaoDocumento('nfce', 'homologacao');
  }
  return db.runTransaction(async tx => {
    const previa = (await tx.get(previaRef)).data();
    if (!previa || previa.tipo !== 'caixa_teste' || previa.uid !== uid) throw new FiscalError('Abra uma revisão de caixa válida.', 409);
    const vendaRef = db.collection(VENDAS_CAIXA).doc(previa.vendaId);
    const venda = (await tx.get(vendaRef)).data();
    if (venda) {
      if (venda.uid !== uid) throw new FiscalError('Venda de teste não encontrada.', 404);
      return { aprovado: true, vendaId: vendaRef.id, operacoes: venda.operacoes as string[] };
    }
    if (time(previa.expiraEm) <= Date.now()) throw new FiscalError('A revisão expirou. Refazer a prévia.', 409);
    if (resultado === 'recusado') return { aprovado: false, vendaId: vendaRef.id, operacoes: [] };
    if (previa.versao !== versaoConfigFiscal(lerConfig((await tx.get(configRef(db))).data()))) {
      throw new FiscalError('A configuração fiscal mudou. Revise a venda novamente.', 409);
    }
    const now = Date.now();
    const docs = previa.documentos as FiscalDoc[];
    const referenciaVenda = `CAIXA-TESTE-${vendaRef.id.toUpperCase()}`;
    const operacoes = docs.map(doc => {
      const ref = db.collection(FILA).doc(operacaoPorVenda(`${referenciaVenda}-${doc.modelo}`));
      tx.create(ref, { doc, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos, estado: 'pronto',
        criadoEm: now, atualizadoEm: now, proxima: now, tentativas: 0, criadoPor: uid,
        referenciaVenda: `${referenciaVenda}-${doc.modelo.toUpperCase()}`, submissao: ref.id, versao: previa.versao });
      return ref.id;
    });
    tx.create(vendaRef, { uid, forma: previa.forma, centavos: previa.centavos, autorizacao: previa.autorizacao, criadoEm: now, referenciaVenda, operacoes });
    return { aprovado: true, vendaId: vendaRef.id, operacoes };
  });
}

export async function consultarCaixaTeste(vendaId: string, uid: string) {
  const db = dbFiscal();
  const venda = (await db.collection(VENDAS_CAIXA).doc(vendaId).get()).data();
  if (!venda || venda.uid !== uid) throw new FiscalError('Venda de teste não encontrada.', 404);
  const notas = await db.getAll(...(venda.operacoes as string[]).map(id => db.collection(FILA).doc(id)));
  return { referenciaVenda: venda.referenciaVenda as string, autorizacao: venda.autorizacao as string, centavos: venda.centavos as number,
    documentos: notas.map(operacaoPublica) };
}

const detalheFiscal = (v: unknown) => str(v, 480)
  .replace(/\b(?:nmcp_|Bearer\s+|https?:\/\/|eyJ)[^\s,;]+/gi, '[ocultado]')
  .replace(/\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{11,}\b/g, '[ocultado]')
  .replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 220);
function parseNota(modelo: Modelo, data: Record<string, unknown>) {
  const d = (modelo === 'nfse' ? data.nota : data.documento) as Record<string, unknown> | null;
  const id = typeof (d?.nota_id ?? d?.id) === 'number' ? String(d?.nota_id ?? d?.id) : d?.nota_id ?? d?.id;
  if (!safeId(id)) return null;
  const status = str(d?.status, 30);
  const estado = status === 'emitida' ? 'autorizada' : ['autorizada','rejeitada','denegada','cancelada'].includes(status) ? status : status === 'erro' ? 'falha_emissor' : 'pendente';
  const motivo = ['rejeitada','denegada','falha_emissor'].includes(estado) ? detalheFiscal(d?.motivo ?? d?.erro) : '';
  return { notaId: id, estado, motivo };
}
const mensagemProvedor = (status: number) => ({
  400: 'O emissor recusou o formato. Confira os dados fiscais e o vínculo da venda.',
  401: 'A chave da integração foi recusada.',
  402: motivoSaldoInsuficiente,
  403: 'A chave não tem permissão para este documento.',
  404: 'Cadastro fiscal ou documento não localizado no emissor.',
  409: 'O emissor informou conflito. Confira a operação no Notas Dev antes de reenviar.',
  422: 'A nota foi recusada na validação fiscal. Consulte o cadastro no Notas Dev.',
}[status] || `Notas Dev indisponível (HTTP ${status}).`);
async function erroProvedor(response: Response) {
  const base = mensagemProvedor(response.status);
  if (![400, 422].includes(response.status)) return base;
  const body = await response.json().catch(() => ({}));
  const detalhe = detalheFiscal(body?.detail);
  return detalhe ? `${base} Retorno: ${detalhe}` : base;
}

export async function processarOperacaoFiscal(id: string) {
  const db = dbFiscal(), ref = db.collection(FILA).doc(id), lease = randomUUID();
  const job = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    const d = snap.data() as Operacao | undefined;
    if (!d || !['pronto','incerto','enviando','pendente'].includes(d.estado) || !(Number(snap.get('proxima')) <= Date.now())) return null;
    tx.update(ref, { lease, proxima: Date.now() + LEASE });
    return d;
  });
  if (!job) return operacaoPublica(await ref.get());
  const finish = async (changes: FirebaseFirestore.UpdateData<FirebaseFirestore.DocumentData>) => {
    await db.runTransaction(async tx => {
      if ((await tx.get(ref)).get('lease') !== lease) return;
      tx.update(ref, { proxima: FieldValue.delete(), lease: FieldValue.delete(), atualizadoEm: Date.now(), ...changes });
    });
    return operacaoPublica(await ref.get());
  };
  const retry = (estado: string, motivo: string, delay = 120_000) => finish({ estado, motivo, proxima: Date.now() + delay });
  const aguardarSaldo = () => finish({ estado: 'pronto', enviadoEm: FieldValue.delete(),
    motivo: 'A última tentativa retornou saldo insuficiente. Nova consulta ao Notas Dev agendada.',
    proxima: Date.now() + esperaSaldoFiscal });
  let mayHaveSent = !!job.enviadoEm;
  try {
    if (job.notaId && job.modelo) {
      const response = await consultarNotasDev(`/${resource(job.modelo)}/${job.notaId}`);
      const n = response.ok ? parseNota(job.modelo, await response.json()) : null;
      if (!n || n.estado === 'pendente') return Date.now() - job.criadoEm < 86_400_000
        ? retry('pendente', 'Aguardando retorno do emissor.', 120_000)
        : finish({ estado: 'pendente', motivo: 'Aguardando retorno do emissor. Atualize a nota para verificar.' });
      return finish({ ...n, motivo: n.motivo || FieldValue.delete() });
    }
    const doc = job.doc;
    if (!doc) throw new FiscalError('Operação sem documento fiscal.', 409);
    if (!mayHaveSent) {
      if (job.reservaId && job.pagamentoId) {
        const reserva = await db.collection('reservas').doc(job.reservaId).get();
        if (job.agendaChave && (chaveAgendaFiscal(reserva.data() || {}) !== job.agendaChave || !(Number(job.visitaEm) <= Date.now()))) {
          throw new FiscalError('A data ou o horário da reserva mudou antes do envio. Confira a agenda.', 409);
        }
        const pago = await verificarPagamentoReserva(job.reservaId, reserva.data() || {}, job.pagamentoId);
        if (job.reservaCentavos !== pago.centavos) throw new FiscalError('O total da reserva mudou depois do preparo desta nota.', 409);
      }
      const serie = await prontidaoDocumento(doc.modelo, doc.ambiente);
      if (serie !== undefined && doc.payload.serie !== serie) throw new FiscalError('A série fiscal mudou. Refazer a revisão com a mesma referência.', 409);
      if (doc.modelo !== 'nfse') {
        const r = await consultarNotasDev(`/${resource(doc.modelo)}/validar`, { body: doc.payload });
        if (r.status === 402) throw new SaldoFiscalInsuficiente();
        if (!r.ok) throw new FiscalError(await erroProvedor(r), r.status >= 500 || r.status === 429 ? 503 : 409);
      }
    }
    const seq = job.tentativas + 1;
    const ready = await db.runTransaction(async tx => {
      const owned = (await tx.get(ref)).get('lease') === lease;
      if (!owned) return false;
      if (!mayHaveSent && versaoConfigFiscal(lerConfig((await tx.get(configRef(db))).data())) !== job.versao) {
        throw new FiscalError(motivoRegrasAlteradas, 409);
      }
      tx.update(ref, { doc, modelo: doc.modelo, centavos: doc.centavos, tentativas: seq, estado: 'enviando',
        enviadoEm: job.enviadoEm || Date.now(), atualizadoEm: Date.now(), proxima: Date.now() + LEASE });
      return true;
    });
    if (!ready) return operacaoPublica(await ref.get());
    mayHaveSent = true;
    const response = await consultarNotasDev(`/${resource(doc.modelo)}`, { body: doc.payload, key: `vagafogo-fiscal-v1-${job.submissao || id}` });
    if (!response.ok) {
      if (response.status === 402) {
        const retorno = await response.json().catch(() => null);
        if (retorno?.error === 'saldo_insuficiente' && !retorno.documento && !retorno.nota) {
          // O replay de um 402 confirma que a chave anterior ficou presa a uma tentativa sem emissão.
          if (response.headers.get('idempotency-replayed') === 'true') {
            return finish({ estado: 'pronto', proxima: Date.now(), submissao: randomUUID(), tentativas: 0, enviadoEm: FieldValue.delete(),
              motivo: 'O Notas Dev repetiu um retorno anterior de saldo insuficiente. Nova tentativa agendada.' });
          }
          return aguardarSaldo();
        }
      }
      if ([402, 409, 429].includes(response.status) || response.status >= 500 || job.enviadoEm) {
        return seq < 5 && response.status !== 409
          ? retry('incerto', mensagemProvedor(response.status), seq * 60_000)
          : finish({ estado: 'incerto', motivo: mensagemProvedor(response.status) });
      }
      return finish({ estado: 'rejeitada', motivo: await erroProvedor(response), doc: FieldValue.delete() });
    }
    const nota = parseNota(doc.modelo, await response.json());
    if (!nota) throw new FiscalError('Retorno sem identificação. Use a mesma operação para verificar.', 503);
    return finish({ ...nota, doc: FieldValue.delete(), motivo: nota.motivo || FieldValue.delete(),
      ...(nota.estado === 'pendente' ? { proxima: Date.now() + INTERVAL } : {}) });
  } catch (err) {
    if (err instanceof SaldoFiscalInsuficiente) return aguardarSaldo();
    const error = err instanceof FiscalError ? err : new FiscalError('Comunicação fiscal temporariamente indisponível.', 503);
    if (mayHaveSent) return job.tentativas < 4 ? retry('incerto', error.message) : finish({ estado: 'incerto', motivo: error.message });
    return finish({ estado: 'falhou', motivo: error.message, doc: FieldValue.delete() });
  }
}

export async function listarOperacoes(antes: number) {
  let query = dbFiscal().collection(FILA).orderBy('criadoEm', 'desc').limit(31);
  if (antes) query = query.startAfter(antes);
  const result = (await query.get()).docs;
  return { operacoes: result.slice(0, 30).map(operacaoPublica), proximo: result.length > 30 ? result[29].get('criadoEm') : null };
}

export type GrupoResumoFiscal = 'autorizadas' | 'emProcessamento' | 'revisar';

function grupoResumoFiscal(estado: string): GrupoResumoFiscal | undefined {
  if (estado === 'autorizada') return 'autorizadas';
  if (['pronto', 'enviando', 'pendente'].includes(estado)) return 'emProcessamento';
  if (['rejeitada', 'falhou', 'denegada', 'incerto', 'falha_emissor'].includes(estado)) return 'revisar';
}

async function operacoesNoPeriodo(dias: 7 | 30, agora: number, campos: string[] = []) {
  const janela = 86_400_000;
  const hoje = Date.parse(diaDaAgendaFiscal(new Date(agora)));
  const calendario = Array.from({ length: dias }, (_, indice) => new Date(hoje - (dias - 1 - indice) * janela).toISOString().slice(0, 10));
  const inicio = Date.parse(`${calendario[0]}T00:00:00-03:00`);
  const limite = 3000;
  const db = dbFiscal();
  const snapshot = await db.collection(FILA).where('criadoEm', '>=', inicio).orderBy('criadoEm', 'desc')
    .select('criadoEm', 'ambiente', 'estado', 'modelo', 'centavos', ...campos).limit(limite + 1).get();
  const operacoes = snapshot.docs.slice(0, limite).filter(nota => {
    const { criadoEm, ambiente } = nota.data() as Operacao;
    return ambiente === 'producao' && Number.isFinite(criadoEm) && criadoEm >= inicio && criadoEm <= agora;
  });
  return { db, calendario, operacoes, parcial: snapshot.size > limite };
}

function valorAutorizado(centavos: number) {
  return Number.isSafeInteger(centavos) && centavos > 0 ? centavos : 0;
}

export async function consultarResumoFiscal(dias: 7 | 30, agora = Date.now()) {
  const { calendario, operacoes, parcial } = await operacoesNoPeriodo(dias, agora);
  const diario = new Map(calendario.map(data => [data, { data, autorizadas: 0, emProcessamento: 0, revisar: 0 }]));
  const modelos = { nfce: 0, nfe: 0, nfse: 0 };
  let centavosAutorizados = 0;
  for (const nota of operacoes) {
    const doc = nota.data() as Operacao;
    const dia = diario.get(diaDaAgendaFiscal(new Date(doc.criadoEm)));
    const grupo = grupoResumoFiscal(doc.estado);
    if (!dia || !grupo) continue;
    dia[grupo]++;
    if (grupo === 'autorizadas') {
      if (doc.modelo && Object.prototype.hasOwnProperty.call(modelos, doc.modelo)) modelos[doc.modelo]++;
      centavosAutorizados += valorAutorizado(doc.centavos);
    }
  }
  return { serie: [...diario.values()], modelos, centavosAutorizados, parcial };
}

export async function listarOperacoesResumoFiscal(dias: 7 | 30, grupo: GrupoResumoFiscal, pagina: number, agora = Date.now()) {
  const { db, operacoes, parcial } = await operacoesNoPeriodo(dias, agora,
    ['atualizadoEm', 'notaId', 'referenciaVenda', 'motivo', 'reservaId', 'pagamentoId', 'lease']);
  const filtradas = operacoes.filter(nota => grupoResumoFiscal(nota.get('estado')) === grupo);
  const limite = 15;
  const paginaAtual = Math.min(pagina, Math.max(0, Math.ceil(filtradas.length / limite) - 1));
  const notas = filtradas.slice(paginaAtual * limite, (paginaAtual + 1) * limite);
  const reservas = [...new Set(notas.flatMap(nota => {
    const d = nota.data() as Operacao;
    return d.reservaId && d.pagamentoId && podeCorrigirPresencaReserva(d, d.reservaId, d.pagamentoId, d.centavos) ? [d.reservaId] : [];
  }))];
  const agendadas = new Map<string, FirebaseFirestore.DocumentData>();
  if (reservas.length) {
    const dados = await db.getAll(
      ...reservas.map(id => db.collection('_fiscal_reservas').doc(id)),
      ...reservas.map(id => db.collection('reservas').doc(id)),
      { fieldMask: ['estado', 'pagamentoId', 'agendadaPara', 'operacoes', 'status'] },
    );
    reservas.forEach((id, indice) => {
      const job = dados[indice].data();
      if (dados[indice + reservas.length].get('status') === 'pago' &&
        job?.estado === 'programada' && Number.isFinite(job.agendadaPara)) agendadas.set(id, job);
    });
  }
  const itens = notas.map(nota => {
    const item = operacaoPublica(nota);
    if (!item.reservaId) return item;
    const agenda = agendadas.get(item.reservaId);
    if (!agenda?.operacoes?.includes(item.id) ||
      !podeCorrigirPresencaReserva(nota.data(), item.reservaId, agenda.pagamentoId, item.centavos)) return item;
    return { ...item, reenvioAgendadoPara: agenda.agendadaPara };
  });
  const centavos = grupo === 'autorizadas' ? filtradas.reduce((total, nota) => total + valorAutorizado(nota.get('centavos')), 0) : 0;
  return { operacoes: itens, total: filtradas.length, pagina: paginaAtual, limite, centavos, parcial };
}

export async function verificarOperacao(id: string) {
  const ref = dbFiscal().collection(FILA).doc(id);
  await dbFiscal().runTransaction(async tx => {
    const s = await tx.get(ref);
    const data = s.data() as Operacao | undefined;
    if (!data) throw new FiscalError('Operação não encontrada.', 404);
    if (s.get('lease') && Number(s.get('proxima')) > Date.now()) return;
    if (data.estado === 'incerto' || ['pendente','autorizada','rejeitada','denegada','cancelada','falha_emissor'].includes(data.estado) && data.notaId) {
      tx.update(ref, { estado: data.notaId ? 'pendente' : 'incerto', proxima: Date.now() });
    }
  });
  return processarOperacaoFiscal(id);
}

let timer: NodeJS.Timeout | undefined;
export function iniciarFilaFiscal() {
  if (timer) return;
  let running = false;
  timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const now = Date.now();
      const due = await dbFiscal().collection(FILA).where('proxima', '<=', now).orderBy('proxima').limit(12).get();
      for (const d of due.docs) await processarOperacaoFiscal(d.id).catch(() => undefined);
      const expired = await dbFiscal().collection(RASCUNHOS).where('expiraEm', '<=', new Date(now)).limit(20).get();
      if (!expired.empty) {
        const batch = dbFiscal().batch();
        for (const d of expired.docs) batch.delete(d.ref);
        await batch.commit();
      }
    } catch { /* independente do fluxo de pagamento */ }
    finally { running = false; }
  }, INTERVAL);
  timer.unref();
}
