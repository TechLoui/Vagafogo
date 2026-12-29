import { randomUUID } from 'crypto';
import { FieldPath, FieldValue, Timestamp } from 'firebase-admin/firestore';
import { digits, FiscalError, montarDocumento, safeId, str, validarEndereco, type Preferencias } from './fiscalDocument';
import { configFiscal, configRef, dbFiscal, esperaSaldoFiscal, lerConfig, operacaoPublica, operacoesDaReserva, podeCorrigirPresencaReserva,
  podeRetomarSaldoReserva, processarOperacaoFiscal, prontidaoDocumento, SaldoFiscalInsuficiente } from './fiscalWorkflow';
import { centavosDaReserva, cnpjAsaas, mensagemAsaasAnterior, obterVinculoReserva, pagamentoDaReserva, referenciaAsaasFiscal,
  motivoPagamentoReservaAnterior, PagamentoReservaNaoConferido, verificarPagamentoReserva } from './fiscalReservaPagamento';
import { chaveComposicaoFiscal, idsDaReserva, itensFiscaisBrunch, motivoComposicao, resolverParcelasReserva } from './fiscalReservaComposicao';
import { chaveAgendaFiscal, diaDaAgendaFiscal, horarioFiscalReserva, instanteFiscalReserva } from './fiscalReservaAgenda';

const FILA = '_fiscal_reservas';
const PAGE_SIZE = 20;
const INTERVAL = 30_000;
const LEASE = 150_000;
const formas = { PIX: 'pix', CREDIT_CARD: 'cartao_credito', DEBIT_CARD: 'cartao_debito', BOLETO: 'boleto' } as const;
const dataHoraLocal = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
const motivoRateioAntigo = 'Informe a parcela da trilha conforme o rateio aprovado. O restante será lançado no brunch.';
const motivoVinculoAntigo = 'Informe o CNPJ da instituição e a autorização do comprovante em Revisar.';
const motivoVinculoLegado = 'O Asaas confirmou o pagamento, mas não retornou os dados do comprovante exigidos para a nota do brunch.';
const motivoVinculoBrunchAntigo = 'Pagamento confirmado. A nota do brunch aguarda o CNPJ da instituição de pagamento e o código de autorização da transação no Asaas.';
const motivoVinculoBrunch = 'Pagamento confirmado. A nota do brunch aguarda o identificador fiscal do pagamento no Asaas.';
const intervalosVinculo = [2, 5, 15, 60];
const motivosReavaliaveis = [motivoRateioAntigo, mensagemAsaasAnterior, motivoVinculoAntigo, motivoVinculoLegado, motivoPagamentoReservaAnterior];
const motivoEndereco = 'Preencha o endereço fiscal, incluindo município e código IBGE.';
const motivoCompetencia = 'A competência da NFS-e está em mês futuro. Confirme com a contabilidade a competência aplicável antes de emitir.';
type Pendencia = 'composicao' | 'competencia' | 'vinculo' | 'endereco' | 'pagamento';
type Parcelas = Awaited<ReturnType<typeof resolverParcelasReserva>>;
type Revisao = { competencia?: string; vinculo?: { cnpj: string; autorizacao: string }; endereco?: Record<string, string> };
type Trabalho = {
  pagamentoId: string; pagoEm: number; atualizadoEm: number; proxima?: number; lease?: string; tentativas?: number;
  estado: 'aguardando' | 'programada' | 'pendencia' | 'enviada'; motivo?: string; operacoes?: string[]; revisao?: Revisao;
  pendencia?: Pendencia; parcelas?: Parcelas; chaveComposicao?: string; agendaChave?: string; agendadaPara?: number; processadaNaAgendaEm?: number;
  brunchPendente?: boolean;
};

class PendenciaReserva extends FiscalError {
  constructor(readonly campo: Pendencia, message: string) { super(message); }
}
const diaValido = (day: unknown): day is string => typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && Number.isFinite(Date.parse(`${day}T12:00:00Z`)) && new Date(`${day}T12:00:00Z`).toISOString().slice(0, 10) === day;

export function competenciaNfseReserva(competencia: unknown, agora = new Date()) {
  if (typeof competencia !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia)) {
    throw new FiscalError('Informe a competência da NFS-e no formato ano e mês.');
  }
  if (competencia > diaDaAgendaFiscal(agora).slice(0, 7)) {
    throw new PendenciaReserva('competencia', motivoCompetencia);
  }
  return competencia;
}

async function prepararDocumentos(trabalho: Trabalho, reserva: Record<string, any>, pago: Awaited<ReturnType<typeof verificarPagamentoReserva>>, parcelas: Parcelas, config: Preferencias, somenteBrunch: boolean) {
  const comprador = { nome: str(reserva.nome, 200), documento: digits(reserva.cpf || reserva.cnpj) };
  if (!comprador.nome || !comprador.documento) throw new FiscalError('Confira o nome e o CPF/CNPJ do titular da reserva.');
  const base = { ambiente: 'producao', ...comprador };
  const documentos = [];
  let vinculoPendente = false;
  if (parcelas.trilha && !somenteBrunch) documentos.push(montarDocumento({ ...base, modelo: 'nfse', centavos: parcelas.trilha,
    descricao: 'Visitação à Trilha Vagafogo', competencia: competenciaNfseReserva(trabalho.revisao?.competencia ?? reserva.data.slice(0, 7)) }, config));
  if (parcelas.brunch) {
    const pagamento = formas[pago.billingType as keyof typeof formas];
    if (!pagamento) throw new FiscalError('Confira a forma de pagamento usada no brunch.');
    const modelo = comprador.documento.length === 14 ? 'nfe' : 'nfce';
    const revisao = trabalho.revisao?.vinculo;
    const manual = /^pay_/i.test(revisao?.autorizacao ?? '') ? undefined : revisao;
    const vinculo = pagamento === 'boleto' ? undefined : manual ?? await obterVinculoReserva(trabalho.pagamentoId, pago).catch(error => {
      if (!(error instanceof FiscalError) || error.status < 500) throw error;
      return undefined;
    });
    vinculoPendente = pagamento !== 'boleto' && !vinculo;
    if (!vinculoPendente) {
      let endereco = trabalho.revisao?.endereco || reserva.enderecoFiscal;
      if (modelo === 'nfe' || parcelas.brunch >= 1000000) {
        try { endereco = validarEndereco(endereco ?? {}); }
        catch { throw new PendenciaReserva('endereco', motivoEndereco); }
      }
      documentos.push(montarDocumento({ ...base, modelo, pagamento, vinculo: vinculo && { ...vinculo, integrado: true },
        endereco, ie: reserva.inscricaoEstadual, ieTipo: reserva.indicadorInscricaoEstadual,
        itens: itensFiscaisBrunch(parcelas).map(item => ({ perfil: 'brunch', descricao: 'Brunch Gastronômico', ...item })) }, config));
    }
  }
  for (const documento of documentos) {
    const serie = await prontidaoDocumento(documento.modelo, documento.ambiente);
    if (serie !== undefined) documento.payload.serie = serie;
  }
  return { documentos, vinculoPendente };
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

export async function prepararReserva(id: string, agendaAtual?: string, recuperarSaldo = false) {
  const db = dbFiscal();
  const ref = db.collection(FILA).doc(id);
  const lease = randomUUID();
  const trabalho = await db.runTransaction(async tx => {
    const job = (await tx.get(ref)).data() as Trabalho | undefined;
    const agora = Date.now();
    if (!job) return;
    const agendaMudou = agendaAtual !== undefined && agendaAtual !== job.agendaChave;
    const recuperarVinculoNaVisita = agendaAtual !== undefined && agendaAtual === job.agendaChave
      && job.estado === 'pendencia' && job.motivo === motivoVinculoBrunchAntigo;
    const reavaliar = !job.lease && (recuperarVinculoNaVisita || (job.motivo !== undefined && motivosReavaliaveis.includes(job.motivo)));
    const devida = job.proxima !== undefined && job.proxima <= agora;
    if (job.lease && Number(job.proxima) > agora) return;
    const correcoes = job.operacoes?.length && (recuperarSaldo || (!job.processadaNaAgendaEm && (devida || (agendaMudou && ['programada','enviada'].includes(job.estado)))))
      ? await tx.getAll(...job.operacoes.map(op => db.collection('_fiscal_operacoes').doc(op))) : [];
    const anterior = !recuperarSaldo && correcoes.find(nota => podeCorrigirPresencaReserva(nota.data(), id, job.pagamentoId, job.parcelas?.brunch ?? nota.get('centavos')));
    const semSaldo = recuperarSaldo ? correcoes.filter(nota => podeRetomarSaldoReserva(nota.data(), id, job.pagamentoId)) : [];
    if (recuperarSaldo && !semSaldo.length) return;
    if (!anterior && !semSaldo.length && job.operacoes?.length && !job.brunchPendente) {
      if (correcoes.length && !correcoes.some(nota => ['pendente','enviando','incerto','pronto'].includes(nota.get('estado')))) {
        tx.update(ref, { processadaNaAgendaEm: agora });
      }
      return;
    }
    if (!devida && !reavaliar && !anterior && !semSaldo.length && !(agendaMudou && job.estado === 'programada')) return;
    tx.update(ref, { lease, proxima: agora + LEASE, ...(reavaliar ? { estado: 'aguardando', motivo: FieldValue.delete() } : {}) });
    return { job, corrigirBrunch: anterior ? anterior.id : undefined, semSaldo };
  });
  if (!trabalho) return;
  const { job, corrigirBrunch, semSaldo } = trabalho;
  const finalizar = async (patch: Record<string, unknown>) => db.runTransaction(async tx => {
    const current = await tx.get(ref);
    if (current.get('lease') !== lease) return;
    tx.update(ref, { lease: FieldValue.delete(), proxima: FieldValue.delete(), atualizadoEm: Date.now(), ...patch });
  });
  let parcelas: Parcelas | undefined;
  try {
    const reservaRef = db.collection('reservas').doc(id);
    const reserva = (await reservaRef.get()).data();
    if (!reserva || reserva.status !== 'pago' || pagamentoDaReserva(reserva) !== job.pagamentoId) {
      throw new FiscalError('Confira a situação da reserva e a cobrança vinculada antes de emitir.');
    }
    if (!diaValido(reserva.data)) throw new FiscalError('Confirme a data da visita antes da emissão.');
    if (corrigirBrunch && reserva.data < diaDaAgendaFiscal()) {
      await finalizar({ estado: 'enviada', processadaNaAgendaEm: Date.now() });
      return;
    }
    const pago = await verificarPagamentoReserva(id, reserva, job.pagamentoId);
    const chave = chaveComposicaoFiscal(reserva);
    const composicao = reserva.comboId || reserva.pacoteIds?.length > 0 || reserva.gruposParticipacao?.length > 0
      ? (await db.collection('_fiscal_reserva_composicoes').doc(id).get()).data() : undefined;
    parcelas = await resolverParcelasReserva(db, reserva, pago.centavos,
      composicao?.chave === chave && composicao.parcelas?.itensBrunch ? composicao.parcelas
        : job.chaveComposicao === chave ? job.parcelas : composicao?.chave === chave ? composicao?.parcelas : undefined);
    const agendaChave = chaveAgendaFiscal(reserva);
    let hora = horarioFiscalReserva(reserva);
    if (!hora && !parcelas.brunch) {
      const pacoteIds = idsDaReserva(reserva);
      const pacotes = pacoteIds.length ? await db.getAll(...pacoteIds.map(pacoteId => db.collection('pacotes').doc(pacoteId))) : [];
      const faixa = pacotes.find(pacote => pacote.get('modoHorario') === 'intervalo');
      hora = horarioFiscalReserva(reserva, faixa?.get('horarioInicio'));
    }
    const visitaEm = instanteFiscalReserva(reserva, hora);
    if (visitaEm === undefined) throw new FiscalError('A reserva está paga. Confira o horário da visita na agenda para liberar a emissão.');
    if (semSaldo.length && (job.agendaChave !== agendaChave || job.agendadaPara !== visitaEm || visitaEm > Date.now())) {
      throw new FiscalError('A agenda mudou após a tentativa sem saldo. Confira a reserva antes de retomar a nota.');
    }
    if (visitaEm > Date.now()) {
      await finalizar({ estado: 'programada', parcelas, chaveComposicao: chave, agendaChave, agendadaPara: visitaEm, proxima: visitaEm,
        motivo: FieldValue.delete(), pendencia: FieldValue.delete(), tentativas: 0 });
      return;
    }
    const config = await configFiscal();
    const trilhaRegistrada = !!job.brunchPendente && !!job.operacoes?.length && !corrigirBrunch;
    const parcelasDaEmissao = semSaldo.length ? {
      ...parcelas,
      trilha: semSaldo.some(nota => nota.get('modelo') === 'nfse') ? parcelas.trilha : 0,
      brunch: semSaldo.some(nota => ['nfce', 'nfe'].includes(nota.get('modelo'))) ? parcelas.brunch : 0,
    } : parcelas;
    const { documentos, vinculoPendente } = await prepararDocumentos(job, reserva, pago, parcelasDaEmissao, config, !!corrigirBrunch || trilhaRegistrada);
    if (semSaldo.length && (vinculoPendente || documentos.length !== semSaldo.length)) {
      throw new FiscalError('Confira os dados originais das notas antes de retomar a emissão.');
    }
    const operacoes = operacoesDaReserva(db, id, documentos, config, { id: job.pagamentoId, centavos: pago.centavos });
    const ids = await db.runTransaction(async tx => {
      if ((await tx.get(ref)).get('lease') !== lease) return;
      const atual = (await tx.get(reservaRef)).data();
      if (!atual || atual.status !== 'pago' || pagamentoDaReserva(atual) !== job.pagamentoId
        || chaveAgendaFiscal(atual) !== agendaChave || centavosDaReserva(atual.valor) !== pago.centavos || chaveComposicaoFiscal(atual) !== chave) {
        throw new FiscalError('A reserva mudou durante a conferência. Reavaliando a emissão.', 503);
      }
      if (JSON.stringify(lerConfig((await tx.get(configRef(db))).data())) !== JSON.stringify(config)) {
        throw new FiscalError('A configuração fiscal mudou durante a conferência. Reavaliando a emissão.', 503);
      }
      const existentes = operacoes.length ? await tx.getAll(...operacoes.map(op => op.ref)) : [];
      if (existentes.some(nota => nota.exists && nota.get('reservaId') !== id)) throw new FiscalError('Já existe emissão com a referência desta reserva. Confira em Acompanhamento.');
      if (trilhaRegistrada && !corrigirBrunch) {
        const notasAnteriores = await tx.getAll(...(job.operacoes ?? []).map(op => db.collection('_fiscal_operacoes').doc(op)));
        const trilha = notasAnteriores.find(nota => nota.get('modelo') === 'nfse');
        if (!trilha || trilha.get('reservaId') !== id || trilha.get('pagamentoId') !== job.pagamentoId ||
          trilha.get('centavos') !== parcelas!.trilha || trilha.get('reservaCentavos') !== pago.centavos) {
          throw new FiscalError('Os valores ou o pagamento mudaram após o registro da nota da trilha. Confira os documentos da reserva.');
        }
      }
      if (!vinculoPendente && corrigirBrunch && (operacoes.length !== 1 || operacoes[0].ref.id !== corrigirBrunch
        || !podeCorrigirPresencaReserva(existentes[0].data(), id, job.pagamentoId, operacoes[0].dados.centavos))) {
        throw new FiscalError('A NFC-e anterior mudou. Confira a nota do brunch em Acompanhamento antes de reemitir.');
      }
      const liberadas: string[] = [];
      operacoes.forEach((op, index) => {
        const anterior = existentes[index].data();
        const dados = { ...op.dados, agendaChave, visitaEm };
        if (semSaldo.length) {
          if (!semSaldo.some(nota => nota.id === op.ref.id) || !podeRetomarSaldoReserva(anterior, id, job.pagamentoId)
            || anterior?.modelo !== dados.modelo || anterior.centavos !== dados.centavos || anterior.reservaCentavos !== dados.reservaCentavos
            || anterior.versao !== dados.versao || anterior.agendaChave !== agendaChave || anterior.visitaEm !== visitaEm) {
            throw new FiscalError('Os dados fiscais mudaram após a tentativa sem saldo. Confira a nota antes de retomar.');
          }
          tx.update(op.ref, { doc: dados.doc, estado: 'pronto', proxima: Date.now(), atualizadoEm: Date.now(), enviadoEm: FieldValue.delete(), motivo: FieldValue.delete() });
          liberadas.push(op.ref.id);
        } else if (!anterior && !corrigirBrunch) { tx.create(op.ref, dados); liberadas.push(op.ref.id); }
        else if (op.ref.id === corrigirBrunch && podeCorrigirPresencaReserva(anterior, id, job.pagamentoId, dados.centavos)) {
          tx.set(op.ref, { ...dados, criadoEm: anterior!.criadoEm, submissao: randomUUID(), rejeicoes: [...(anterior!.rejeicoes ?? []), {
            notaId: anterior!.notaId ?? '', motivo: anterior!.motivo, atualizadoEm: anterior!.atualizadoEm,
          }] });
          liberadas.push(op.ref.id);
        }
      });
      const referencias = [...new Set([...(job.operacoes ?? []), ...operacoes.map(op => op.ref.id)])];
      const tentativas = job.brunchPendente ? job.tentativas ?? 0 : 0;
      const intervalo = intervalosVinculo[tentativas];
      tx.update(ref, { operacoes: referencias, atualizadoEm: Date.now(), parcelas, chaveComposicao: chave,
        agendaChave, agendadaPara: visitaEm, lease: FieldValue.delete(),
        ...(vinculoPendente ? {
          estado: intervalo ? 'aguardando' : 'pendencia', brunchPendente: true, pendencia: 'vinculo',
          motivo: motivoVinculoBrunch, tentativas: tentativas + 1,
          proxima: intervalo ? Date.now() + intervalo * 60_000 : FieldValue.delete(),
        } : { estado: 'enviada', processadaNaAgendaEm: Date.now(), brunchPendente: FieldValue.delete(),
          proxima: FieldValue.delete(), motivo: FieldValue.delete(), pendencia: FieldValue.delete() }) });
      return liberadas;
    });
    for (const idOperacao of ids ?? []) void processarOperacaoFiscal(idOperacao).catch(() => undefined);
  } catch (error) {
    const motivo = error instanceof FiscalError ? error.message : 'Falha temporária ao preparar a emissão.';
    const pendencia = error instanceof PendenciaReserva ? error.campo
      : error instanceof PagamentoReservaNaoConferido ? 'pagamento' : motivo === motivoComposicao ? 'composicao' : undefined;
    const tentativas = (job.tentativas ?? 0) + 1;
    const aguardandoSaldo = error instanceof SaldoFiscalInsuficiente;
    const tentar = aguardandoSaldo || ((!(error instanceof FiscalError) || error.status >= 500) && tentativas <= 5);
    await finalizar({ estado: tentar ? 'aguardando' : 'pendencia', tentativas, motivo,
      pendencia: pendencia ?? FieldValue.delete(), parcelas: parcelas ?? job.parcelas ?? FieldValue.delete(),
      ...(tentar ? { proxima: Date.now() + (aguardandoSaldo ? esperaSaldoFiscal : tentativas * 60_000) } : {}) });
  }
}

function campoDaPendencia(data: Trabalho): Pendencia | undefined {
  if (data.pendencia) return data.pendencia;
  if (data.motivo === motivoPagamentoReservaAnterior) return 'pagamento';
  if (data.motivo === motivoVinculoAntigo || data.motivo === motivoVinculoLegado || data.motivo === motivoVinculoBrunchAntigo) return 'vinculo';
  if (data.motivo === motivoEndereco) return 'endereco';
  if (data.motivo === motivoCompetencia) return 'competencia';
  return undefined;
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
    const reavaliando = data.motivo === motivoRateioAntigo;
    const agendamento = data.estado === 'programada' && typeof data.agendadaPara === 'number' && Number.isFinite(data.agendadaPara)
      ? dataHoraLocal.format(data.agendadaPara) : undefined;
    const documentos = notas.filter(nota => nota.exists).map(nota => {
      const item = operacaoPublica(nota);
      return agendamento && podeCorrigirPresencaReserva(nota.data(), doc.id, data.pagamentoId, item.centavos)
        ? { ...item, motivo: `${item.motivo} Reenvio programado para ${agendamento}.` } : item;
    });
    const pendencia = campoDaPendencia(data);
    const total = reserva ? centavosDaReserva(reserva.valor) : null;
    const ativa = reserva?.status === 'pago' && pagamentoDaReserva(reserva) === data.pagamentoId;
    const parcelasAtuais = ativa && data.chaveComposicao === chaveComposicaoFiscal(reserva!) && data.parcelas
      && data.parcelas.brunch + data.parcelas.trilha === total ? data.parcelas : undefined;
    return { id: doc.id, pagoEm: data.pagoEm, estado: !reserva ? 'origem_indisponivel' : reavaliando ? 'aguardando' : data.estado,
      motivo: !reserva ? undefined : reavaliando ? undefined
        : data.motivo ?? (agendamento && !documentos.length ? `Emissão programada para ${agendamento}.` : undefined),
      pendencia, parcelas: parcelasAtuais, agendadaPara: data.agendadaPara, brunchPendente: data.brunchPendente === true,
      origemIndisponivel: !reserva,
      ...(safeId(data.pagamentoId) && data.pagamentoId.startsWith('pay_')
        ? { referenciaAsaas: data.pagamentoId, instituicaoAsaas: cnpjAsaas } : {}),
      nome: str(reserva?.nome), atividade: str(reserva?.atividade), data: str(reserva?.data, 10), horario: str(reserva?.horario, 15),
      centavos: total, forma: str(reserva?.formaPagamento, 24), cancelada: reserva?.status !== 'pago',
      documentos };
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
    if (reserva.status !== 'pago' || pagamentoDaReserva(reserva) !== job.pagamentoId) {
      throw new FiscalError('Confira a situação da reserva e da cobrança vinculada antes de reavaliar.', 409);
    }
    const campo = campoDaPendencia(job);
    const conferindoVinculo = job.estado === 'aguardando' && job.brunchPendente === true && campo === 'vinculo';
    if ((!conferindoVinculo && job.estado !== 'pendencia') || job.lease || (job.operacoes?.length && job.processadaNaAgendaEm)) {
      throw new FiscalError('A reserva está sendo processada. Atualize a consulta para conferir a situação.', 409);
    }
    if (Object.keys(revisao).some(key => key !== campo)) throw new FiscalError('Preencha somente o dado solicitado para esta reserva.');
    const codigo = revisao.vinculo?.autorizacao;
    if (codigo && /^pay_/i.test(codigo)) {
      if (!referenciaAsaasFiscal(codigo) || codigo !== job.pagamentoId) throw new FiscalError('Use a referência Asaas da própria reserva.');
      if (reserva.formaPagamento === 'PIX') throw new FiscalError('Para Pix, informe o identificador da transação do comprovante.');
    }
    tx.update(ref, { estado: 'aguardando', revisao: { ...job.revisao, ...revisao }, motivo: FieldValue.delete(), pendencia: FieldValue.delete(),
      tentativas: conferindoVinculo && !revisao.vinculo ? job.tentativas ?? 0 : 0, proxima: Date.now(), atualizadoEm: Date.now() });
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
  let conferirRejeicoesAnteriores = true;
  const run = async () => {
    executando = true;
    try {
      do {
        novaRodada = false;
        try {
          await registrarPagamentos(inicio);
          const fila = dbFiscal().collection(FILA);
          const [pendentes, rateiosAntigos, visitas] = await Promise.all([
            fila.where('proxima', '<=', Date.now()).orderBy('proxima').limit(8).get(),
            fila.where('motivo', 'in', motivosReavaliaveis).limit(8).get(),
            dbFiscal().collection('reservas').where('data', '==', diaDaAgendaFiscal()).get(),
          ]);
          const agenda = new Map(visitas.docs.filter(visita => visita.get('status') === 'pago').map(visita => [visita.id, chaveAgendaFiscal(visita.data())]));
          const ids = new Set([...pendentes.docs, ...rateiosAntigos.docs].map(job => job.id));
          if (conferirRejeicoesAnteriores) {
            const anteriores = await dbFiscal().collection('_fiscal_operacoes').where('estado', '==', 'rejeitada').get().catch(() => undefined);
            if (anteriores) {
              for (const nota of anteriores.docs) {
                const id = nota.get('reservaId');
                if (safeId(id) && nota.get('modelo') === 'nfce' && /\b717\b/.test(nota.get('motivo') ?? '')) agenda.set(id, agenda.get(id) ?? 'rejeicao-presenca');
              }
              conferirRejeicoesAnteriores = false;
            }
          }
          for (const id of new Set([...ids, ...agenda.keys()])) await prepararReserva(id, agenda.get(id)).catch(() => undefined);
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
