import { randomUUID } from 'crypto';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { digits, FiscalError, montarDocumento, safeId, str, type Preferencias } from './fiscalDocument';
import { configFiscal, configRef, dbFiscal, lerConfig, operacaoPublica, operacoesDaReserva, processarOperacaoFiscal, prontidaoDocumento } from './fiscalWorkflow';
import { centavosDaReserva, consultarAsaasFiscal, pagamentoDaReserva, verificarPagamentoReserva } from './fiscalReservaPagamento';

const FILA = '_fiscal_reservas';
const PAGE_SIZE = 20;
const INTERVAL = 30_000;
const LEASE = 150_000;
const formas = { PIX: 'pix', CREDIT_CARD: 'cartao_credito', DEBIT_CARD: 'cartao_debito', BOLETO: 'boleto' } as const;
const diaLocal = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
type Perfil = 'trilha' | 'brunch';
type Revisao = { trilhaCentavos?: number; competencia?: string; vinculo?: { cnpj: string; autorizacao: string }; endereco?: Record<string, string> };
type Trabalho = {
  pagamentoId: string; pagoEm: number; atualizadoEm: number; proxima?: number; lease?: string; tentativas?: number;
  estado: 'aguardando' | 'programada' | 'pendencia' | 'enviada'; motivo?: string; operacoes?: string[]; revisao?: Revisao;
};

const nomeFiscal = (name: unknown) => str(name).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const diaValido = (day: unknown): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && Number.isFinite(Date.parse(`${day}T12:00:00Z`)) && new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day;

export function competenciaNfseReserva(competencia: unknown, agora = new Date()) {
  if (typeof competencia !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) {
    throw new FiscalError('Informe a competência da NFS-e no formato ano e mês.');
  }
  if (competencia > diaLocal.format(agora).slice(0, 7)) {
    throw new FiscalError('A competência da NFS-e está em mês futuro. Confirme com a contabilidade a competência aplicável antes de emitir.');
  }
  return competencia;
}

export function perfisFiscaisReserva(nomes: string[]): Perfil[] {
  const perfis = nomes.map(name => {
    const nome = nomeFiscal(name);
    if (['brunch', 'brunch gastronomico'].includes(nome)) return 'brunch';
    if (['trilha', 'trilha vagafogo', 'trilha ecologica', 'trilha ecologica vagafogo'].includes(nome)) return 'trilha';
    throw new FiscalError('Há uma experiência sem classificação fiscal de reserva. Confira o pacote com a contabilidade.');
  });
  if (!perfis.length) throw new FiscalError('A reserva não tem os pacotes identificados. Confira seus itens antes de emitir.');
  return [...new Set(perfis)];
}

export function ratearReserva(total: number, perfis: Perfil[], trilhaCentavos?: number) {
  if (perfis.length === 1) return { trilha: perfis[0] === 'trilha' ? total : 0, brunch: perfis[0] === 'brunch' ? total : 0 };
  if (trilhaCentavos === undefined || !Number.isSafeInteger(trilhaCentavos) || trilhaCentavos <= 0 || trilhaCentavos >= total) {
    throw new FiscalError('Informe a parcela da trilha conforme o rateio aprovado. O restante será lançado no brunch.');
  }
  return { trilha: trilhaCentavos, brunch: total - trilhaCentavos };
}

async function pacotesDaReserva(db: FirebaseFirestore.Firestore, reserva: Record<string, any>) {
  const grupos: Record<string, unknown>[] = Array.isArray(reserva.gruposParticipacao) ? reserva.gruposParticipacao : [];
  const ids = [...new Set([
    ...(Array.isArray(reserva.pacoteIds) ? reserva.pacoteIds : []),
    ...grupos.flatMap(grupo => Array.isArray(grupo?.pacoteIds) ? grupo.pacoteIds : []),
  ])];
  if (!ids.length && !reserva.comboId && !grupos.length) return perfisFiscaisReserva([reserva.atividade || '']);
  if (!ids.length || ids.length > 10 || !ids.every(safeId)) throw new FiscalError('Confira os pacotes registrados nesta reserva.');
  const pacotes = await db.getAll(...ids.map(id => db.collection('pacotes').doc(id)));
  return perfisFiscaisReserva(pacotes.map(pacote => str(pacote.get('nome'))));
}

async function prepararDocumentos(db: FirebaseFirestore.Firestore, id: string, trabalho: Trabalho, reserva: Record<string, any>, config: Preferencias) {
  const pago = await verificarPagamentoReserva(id, reserva, trabalho.pagamentoId);
  const perfis = await pacotesDaReserva(db, reserva);
  const parcelas = ratearReserva(pago.centavos, perfis, trabalho.revisao?.trilhaCentavos);
  const comprador = { nome: str(reserva.nome, 200), documento: digits(reserva.cpf || reserva.cnpj) };
  if (!comprador.nome || !comprador.documento) throw new FiscalError('Confira o nome e o CPF/CNPJ do titular da reserva.');
  const base = { ambiente: 'producao', ...comprador };
  const documentos = [];
  if (parcelas.trilha) documentos.push(montarDocumento({ ...base, modelo: 'nfse', centavos: parcelas.trilha,
    descricao: 'Visitação à Trilha Vagafogo', competencia: competenciaNfseReserva(trabalho.revisao?.competencia ?? reserva.data.slice(0, 7)) }, config));
  if (parcelas.brunch) {
    const pagamento = formas[pago.billingType as keyof typeof formas];
    if (!pagamento) throw new FiscalError('Confira a forma de pagamento usada no brunch.');
    const modelo = comprador.documento.length === 14 ? 'nfe' : 'nfce';
    let vinculo = trabalho.revisao?.vinculo;
    if (pagamento !== 'boleto' && !vinculo) {
      const info = await consultarAsaasFiscal(`payments/${trabalho.pagamentoId}/billingInfo`);
      const meios = pagamento === 'pix' ? info.pix : info.creditCard;
      const cnpj = digits(meios?.cnpjCredenciadora || meios?.acquirerCnpj);
      const autorizacao = str(pagamento === 'pix' ? meios?.endToEndIdentifier : meios?.authorizationCode, 32);
      if (!cnpj || !autorizacao) throw new FiscalError('Informe o CNPJ da instituição e a autorização do comprovante em Revisar.');
      vinculo = { cnpj, autorizacao };
    }
    documentos.push(montarDocumento({ ...base, modelo, pagamento, vinculo: vinculo && { ...vinculo, integrado: true },
      endereco: trabalho.revisao?.endereco || reserva.enderecoFiscal, ie: reserva.inscricaoEstadual, ieTipo: reserva.indicadorInscricaoEstadual,
      itens: [{ perfil: 'brunch', descricao: 'Brunch Gastronômico', quantidade: 1, centavos: parcelas.brunch }] }, config, 2));
  }
  for (const documento of documentos) {
    const serie = await prontidaoDocumento(documento.modelo, documento.ambiente);
    if (serie !== undefined) documento.payload.serie = serie;
  }
  return documentos;
}

async function registrarPagamentos(inicio: Timestamp) {
  const db = dbFiscal();
  const checkpoint = db.collection('_fiscal_config').doc('cursor_reservas_pagas');
  const anterior = await db.runTransaction(async tx => {
    const atual = (await tx.get(checkpoint)).data();
    if (atual) return atual;
    const cursor = { data: inicio, id: '' };
    tx.create(checkpoint, cursor);
    return cursor;
  });
  const query = db.collection('reservas').where('dataPagamento', '<=', Timestamp.now())
    .orderBy('dataPagamento').orderBy(FieldPath.documentId()).limit(40);
  const pagina = await (anterior.id ? query.startAfter(anterior.data, anterior.id) : query.startAt(anterior.data)).get();
  for (const reserva of pagina.docs) {
    const dados = reserva.data();
    const pagamentoId = pagamentoDaReserva(dados);
    if (dados.status !== 'pago' || !safeId(reserva.id) || reserva.id.length > 60 || !safeId(pagamentoId) || !pagamentoId.startsWith('pay_')) continue;
    const now = Date.now();
    await db.collection(FILA).doc(reserva.id).create({ pagamentoId, pagoEm: dados.dataPagamento.toMillis(), atualizadoEm: now, proxima: now, estado: 'aguardando' })
      .catch(error => { if (error?.code !== 6) throw error; });
  }
  const ultima = pagina.docs[pagina.docs.length - 1];
  if (!ultima) return;
  await db.runTransaction(async tx => {
    const current = (await tx.get(checkpoint)).data();
    const data = ultima.get('dataPagamento') as Timestamp;
    if (!current || data.valueOf() > current.data.valueOf() || (data.isEqual(current.data) && ultima.id > current.id)) {
      tx.set(checkpoint, { data, id: ultima.id });
    }
  });
}

export async function prepararReserva(id: string) {
  const db = dbFiscal();
  const ref = db.collection(FILA).doc(id);
  const lease = randomUUID();
  const trabalho = await db.runTransaction(async tx => {
    const job = (await tx.get(ref)).data() as Trabalho | undefined;
    const agora = Date.now();
    const agendadaSemEnvio = job?.estado === 'programada' && !job.lease;
    if (!job || job.operacoes?.length || (!agendadaSemEnvio && (job.proxima === undefined || job.proxima > agora))) return;
    tx.update(ref, { lease, proxima: agora + LEASE, ...(agendadaSemEnvio ? { estado: 'aguardando', motivo: FieldValue.delete() } : {}) });
    return job;
  });
  if (!trabalho) return;
  const finalizar = async (patch: Record<string, unknown>) => db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('lease') !== lease) return;
    tx.update(ref, { lease: FieldValue.delete(), proxima: FieldValue.delete(), atualizadoEm: Date.now(), ...patch });
  });
  try {
    const reservaRef = db.collection('reservas').doc(id);
    const reserva = (await reservaRef.get()).data();
    if (!reserva || reserva.status !== 'pago' || pagamentoDaReserva(reserva) !== trabalho.pagamentoId) {
      throw new FiscalError('Confira a situação da reserva e a cobrança vinculada antes de emitir.');
    }
    if (!diaValido(reserva.data)) throw new FiscalError('Confirme a data da visita antes da emissão.');
    const config = await configFiscal();
    const docs = await prepararDocumentos(db, id, trabalho, reserva, config);
    const operacoes = operacoesDaReserva(db, id, docs, config, { id: trabalho.pagamentoId, centavos: centavosDaReserva(reserva.valor) });
    const ids = await db.runTransaction(async tx => {
      if ((await tx.get(ref)).get('lease') !== lease) return;
      const atual = (await tx.get(reservaRef)).data();
      if (!atual || atual.status !== 'pago' || pagamentoDaReserva(atual) !== trabalho.pagamentoId
        || atual.data !== reserva.data || centavosDaReserva(atual.valor) !== centavosDaReserva(reserva.valor)) {
        throw new FiscalError('A reserva mudou durante a conferência. Reavaliando a emissão.', 503);
      }
      if (JSON.stringify(lerConfig((await tx.get(configRef(db))).data())) !== JSON.stringify(config)) {
        throw new FiscalError('A configuração fiscal mudou durante a conferência. Reavaliando a emissão.', 503);
      }
      const existentes = await tx.getAll(...operacoes.map(op => op.ref));
      if (existentes.some(nota => nota.exists && nota.get('reservaId') !== id)) throw new FiscalError('Já existe emissão com a referência desta reserva. Confira em Acompanhamento.');
      operacoes.forEach((op, index) => { if (!existentes[index].exists) tx.create(op.ref, op.dados); });
      tx.update(ref, { estado: 'enviada', operacoes: operacoes.map(op => op.ref.id), atualizadoEm: Date.now(),
        lease: FieldValue.delete(), proxima: FieldValue.delete(), motivo: FieldValue.delete() });
      return operacoes.map(op => op.ref.id);
    });
    for (const idOperacao of ids ?? []) void processarOperacaoFiscal(idOperacao).catch(() => undefined);
  } catch (error) {
    const motivo = error instanceof FiscalError ? error.message : 'Falha temporária ao preparar a emissão.';
    const tentativas = (trabalho.tentativas ?? 0) + 1;
    const tentar = (!(error instanceof FiscalError) || error.status >= 500) && tentativas <= 5;
    await finalizar({ estado: tentar ? 'aguardando' : 'pendencia', tentativas, motivo, ...(tentar ? { proxima: Date.now() + tentativas * 60_000 } : {}) });
  }
}

export async function listarReservasFiscais(antes: number, id?: string) {
  const db = dbFiscal();
  const fila = db.collection(FILA);
  const query = fila.orderBy('pagoEm', 'desc').limit(PAGE_SIZE + 1);
  const snapshot = id ? [await fila.doc(id).get()].filter(doc => doc.exists) : (await (antes ? query.offset(antes) : query).get()).docs;
  const pagina = await Promise.all(snapshot.slice(0, PAGE_SIZE).map(async doc => {
    const data = doc.data() as Trabalho;
    const [reservaSnap, ...notas] = await db.getAll(db.collection('reservas').doc(doc.id), ...(data.operacoes || []).map(id => db.collection('_fiscal_operacoes').doc(id)));
    const reserva = reservaSnap.data();
    return { id: doc.id, pagoEm: data.pagoEm, estado: data.estado === 'programada' ? 'aguardando' : data.estado,
      motivo: data.estado === 'programada' ? undefined : data.motivo,
      nome: str(reserva?.nome), atividade: str(reserva?.atividade), data: str(reserva?.data, 10), horario: str(reserva?.horario, 15),
      centavos: centavosDaReserva(reserva?.valor), forma: str(reserva?.formaPagamento, 24), cancelada: reserva?.status !== 'pago',
      documentos: notas.filter(nota => nota.exists).map(operacaoPublica) };
  }));
  return { reservas: pagina, proximo: !id && snapshot.length > PAGE_SIZE ? antes + PAGE_SIZE : null };
}

export async function revisarReservaFiscal(id: string, revisao: Revisao) {
  if (revisao.competencia !== undefined) competenciaNfseReserva(revisao.competencia);
  const db = dbFiscal();
  const ref = db.collection(FILA).doc(id);
  await db.runTransaction(async tx => {
    const job = (await tx.get(ref)).data() as Trabalho | undefined;
    const reserva = (await tx.get(db.collection('reservas').doc(id))).data();
    if (!job || !reserva) throw new FiscalError('Reserva fiscal não encontrada.', 404);
    if (job.estado !== 'pendencia' || job.operacoes?.length || job.lease) throw new FiscalError('A reserva já está em processamento.', 409);
    if (revisao.trilhaCentavos !== undefined && (!Number.isSafeInteger(revisao.trilhaCentavos) || revisao.trilhaCentavos <= 0
      || revisao.trilhaCentavos >= centavosDaReserva(reserva.valor))) throw new FiscalError('A parcela da trilha deve ser maior que zero e menor que o total pago.');
    tx.update(ref, { estado: 'aguardando', revisao: { ...job.revisao, ...revisao }, motivo: FieldValue.delete(), tentativas: 0, proxima: Date.now(), atualizadoEm: Date.now() });
  });
  sinalizarPagamentoFiscal();
}

let timer: NodeJS.Timeout | undefined;
let solicitarExecucao: (() => void) | undefined;

export function sinalizarPagamentoFiscal() {
  solicitarExecucao?.();
}

export function iniciarFiscalReservas() {
  if (timer) return;
  const inicio = Timestamp.now();
  let executando = false;
  let novaRodada = false;
  const run = async () => {
    executando = true;
    try {
      do {
        novaRodada = false;
        try {
          await registrarPagamentos(inicio);
          const fila = dbFiscal().collection(FILA);
          const [pendentes, programadas] = await Promise.all([
            fila.where('proxima', '<=', Date.now()).orderBy('proxima').limit(8).get(),
            fila.where('estado', '==', 'programada').limit(8).get(),
          ]);
          const ids = new Set([...pendentes.docs, ...programadas.docs].map(job => job.id));
          for (const id of ids) await prepararReserva(id).catch(() => undefined);
        } catch { /* O cursor permanece salvo para a próxima tentativa. */ }
      } while (novaRodada);
    }
    finally { executando = false; }
  };
  solicitarExecucao = () => {
    novaRodada = true;
    if (!executando) void run();
  };
  timer = setInterval(solicitarExecucao, INTERVAL);
  timer.unref();
  solicitarExecucao();
}
