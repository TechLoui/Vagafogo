import { createHash, randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { obterFirestoreAdmin } from './firebaseAdmin';
import { consultarNotasDev, seriesProducaoNotasDev } from './notasDev';
import { Ambiente, configInicial, FiscalDoc, FiscalError, Modelo, montarDocumento, Preferencias, resource, safeId, str } from './fiscalDocument';
import { conferirVersaoRascunho, fiscalDraftRef, lerReferenciaRascunho, type DraftLink } from './fiscalDrafts';
import { verificarPagamentoReserva } from './fiscalReservaPagamento';

const FILA = '_fiscal_operacoes';
const CONFIG = '_fiscal_config';
const RASCUNHOS = '_fiscal_previa';
const LEASE = 90_000;
const INTERVAL = 30_000;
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
const frozenConfig = (config: Preferencias) => hash(config);
const operacaoPorVenda = (referencia: string) => `venda-${hash(referencia).slice(0, 40)}`;
export const referenciaFiscalReserva = (id: string, modelo: Modelo) => `RESERVA-${id.toUpperCase()}-${modelo === 'nfse' ? 'TRILHA' : 'BRUNCH'}`;
const time = (value: unknown) => value instanceof Date ? value.getTime()
  : value && typeof (value as { toMillis?: unknown }).toMillis === 'function' ? (value as FirebaseFirestore.Timestamp).toMillis()
  : 0;

const json = async (path: string) => {
  const r = await consultarNotasDev(path);
  if (!r.ok) throw new FiscalError('Não foi possível consultar o cadastro no Notas Dev. Confira a conexão e as permissões da chave.', r.status >= 500 ? 503 : 409);
  return r.json();
};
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
  if (ambiente === 'producao' && !(Number(checks[1]?.notas_disponiveis) > 0)) throw new FiscalError('Saldo insuficiente no Notas Dev.', 409);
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
  reservaId?: string; pagamentoId?: string; reservaCentavos?: number;
};
export function operacaoPublica(snap: FirebaseFirestore.DocumentSnapshot) {
  const d = snap.data() as Operacao | undefined;
  if (!d) throw new FiscalError('Operação não encontrada.', 404);
  return { id: snap.id, ambiente: d.ambiente, estado: d.estado,
    modelo: d.modelo, centavos: d.centavos, notaId: d.notaId, atualizadoEm: d.atualizadoEm, motivo: d.motivo, referenciaVenda: d.referenciaVenda,
    reservaId: d.reservaId };
}

export function operacoesDaReserva(db: FirebaseFirestore.Firestore, id: string, documentos: FiscalDoc[], config: Preferencias, pagamento: { id: string; centavos: number }) {
  const now = Date.now();
  return documentos.map(doc => {
    const referenciaVenda = referenciaFiscalReserva(id, doc.modelo);
    const ref = db.collection(FILA).doc(operacaoPorVenda(referenciaVenda));
    const dados = { doc, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos, estado: 'pronto',
      reservaId: id, pagamentoId: pagamento.id, reservaCentavos: pagamento.centavos, referenciaVenda, criadoEm: now, atualizadoEm: now, proxima: now, tentativas: 0,
      criadoPor: 'automacao-reservas', submissao: ref.id, versao: frozenConfig(config) };
    return { ref, dados };
  });
}

export async function criarPrevia(raw: Record<string, unknown>, uid: string) {
  const db = dbFiscal(), config = await configFiscal();
  const rascunho = lerReferenciaRascunho(raw.rascunho);
  if (rascunho) conferirVersaoRascunho((await fiscalDraftRef(db, rascunho.id).get()).data(), rascunho.versao);
  if (raw.ambiente === 'producao' && raw.vendaAvulsaConferida !== true) {
    throw new FiscalError('Confirme que é uma venda de balcão ainda sem nota no Asaas, CPlug ou outro emissor.');
  }
  const refVenda = str(raw.referenciaVenda, 90).toUpperCase();
  if (raw.ambiente === 'producao' && (!/^[A-Z0-9][A-Z0-9_.-]{1,79}$/.test(refVenda) || /^\d{13,19}$/.test(refVenda))) {
    throw new FiscalError('Informe uma referência única da venda, como o número do pedido. Use letras, números, ponto, traço ou sublinhado.');
  }
  const idVenda = refVenda && raw.ambiente === 'producao' ? operacaoPorVenda(refVenda) : '';
  const existing = idVenda ? (await db.collection(FILA).doc(idVenda).get()).data() : null;
  if (existing && !['falhou', 'rejeitada'].includes(existing.estado)) {
    throw new FiscalError('Já existe uma operação para essa referência de venda. Consulte Acompanhamento. Para outra venda, use a referência da nova comanda.', 409);
  }
  const doc = montarDocumento(raw, config, existing?.reservaId ? 2 : 1);
  if (existing?.reservaId && (doc.modelo !== existing.modelo || doc.centavos !== existing.centavos)) {
    throw new FiscalError('A correção deve manter o modelo e o valor registrados para este documento da reserva.', 409);
  }
  if (doc.ambiente === 'producao') {
    const serie = await prontidaoDocumento(doc.modelo, doc.ambiente);
    if (serie !== undefined) doc.payload.serie = serie;
  }
  const token = randomUUID();
  const expiraEm = new Date(Date.now() + 20 * 60_000);
  await db.collection(RASCUNHOS).doc(token).create({ uid, doc, idVenda, refVenda, expiraEm, versao: frozenConfig(config), ...(rascunho ? { rascunho } : {}) });
  return { token, modelo: doc.modelo, ambiente: doc.ambiente, centavos: doc.centavos,
    descricao: str(raw.descricao) || (Array.isArray(raw.itens) ? raw.itens.map(i => str(i?.descricao)).join(', ').slice(0, 180) : ''),
    ...(idVenda ? { referenciaVenda: refVenda } : {}) };
}

export async function confirmarPrevia(token: string, uid: string, podeEmitirOficial = true) {
  const db = dbFiscal(), prev = db.collection(RASCUNHOS).doc(token);
  return db.runTransaction(async tx => {
    const draft = (await tx.get(prev)).data();
    if (!draft || draft.uid !== uid || time(draft.expiraEm) <= Date.now()) throw new FiscalError('A revisão expirou. Refazer a prévia.', 409);
    if (draft.operacaoId) return draft.operacaoId as string;
    const doc = draft.doc as FiscalDoc;
    if (doc.ambiente === 'producao' && !podeEmitirOficial) throw new FiscalError('Um administrador precisa confirmar a nota oficial.', 403);
    const c = lerConfig((await tx.get(configRef(db))).data());
    if (draft.versao !== frozenConfig(c)) throw new FiscalError('A configuração mudou. Revise a nota novamente.', 409);
    const ref = db.collection(FILA).doc(draft.idVenda || `manual-${token}`);
    const existing = (await tx.get(ref)).data() as Operacao | undefined;
    if (existing && !['falhou', 'rejeitada'].includes(existing.estado)) throw new FiscalError('Já existe uma operação fiscal para esta venda.', 409);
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
  402: 'Saldo insuficiente no Notas Dev.',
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
        const pago = await verificarPagamentoReserva(job.reservaId, reserva.data() || {}, job.pagamentoId);
        if (job.reservaCentavos !== pago.centavos) throw new FiscalError('O total da reserva mudou depois do preparo desta nota.', 409);
      }
      const serie = await prontidaoDocumento(doc.modelo, doc.ambiente);
      if (serie !== undefined && doc.payload.serie !== serie) throw new FiscalError('A série fiscal mudou. Refazer a revisão com a mesma referência.', 409);
      if (doc.modelo !== 'nfse') {
        const r = await consultarNotasDev(`/${resource(doc.modelo)}/validar`, { body: doc.payload });
        if (!r.ok) throw new FiscalError(await erroProvedor(r), r.status >= 500 || r.status === 429 ? 503 : 409);
      }
    }
    const seq = job.tentativas + 1;
    const ready = await db.runTransaction(async tx => {
      const owned = (await tx.get(ref)).get('lease') === lease;
      if (!owned) return false;
      if (!mayHaveSent && frozenConfig(lerConfig((await tx.get(configRef(db))).data())) !== job.versao) {
        throw new FiscalError('As regras mudaram após a revisão. Prepare novamente a nota com a mesma referência.', 409);
      }
      tx.update(ref, { doc, modelo: doc.modelo, centavos: doc.centavos, tentativas: seq, estado: 'enviando',
        enviadoEm: job.enviadoEm || Date.now(), atualizadoEm: Date.now(), proxima: Date.now() + LEASE });
      return true;
    });
    if (!ready) return operacaoPublica(await ref.get());
    mayHaveSent = true;
    const response = await consultarNotasDev(`/${resource(doc.modelo)}`, { body: doc.payload, key: `vagafogo-fiscal-v1-${job.submissao || id}` });
    if (!response.ok) {
      if ([409, 429].includes(response.status) || response.status >= 500 || job.enviadoEm) {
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
