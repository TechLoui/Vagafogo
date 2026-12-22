import { createHash } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { catalogoPdv, type ItemPdv } from './fiscalPdvCatalogo';
import { digits, documentoValido, FiscalError, montarDocumento, produtoFiscal, safeId, str, type FiscalDoc, type Preferencias } from './fiscalDocument';
import { diaDaAgendaFiscal } from './fiscalReservaAgenda';
import { centavosDaReserva, consultarAsaasFiscal, obterVinculoReserva } from './fiscalReservaPagamento';
import { configFiscal, configRef, dbFiscal, enfileirarDocumentosPdv, lerConfig, operacoesDoPdv, processarOperacaoFiscal,
  prontidaoDocumento, versaoConfigFiscal } from './fiscalWorkflow';

const COLECAO = '_fiscal_pdv_vendas';
const ESPERA = 8_000;
const STATUS_PAGOS = ['RECEIVED', 'CONFIRMED'];
const idValido = (id: unknown): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id);
export const referenciaPdvValida = (value: unknown): value is string => typeof value === 'string' && value.startsWith('PDV-') && idValido(value.slice(4));

type Venda = {
  uid: string; assinatura: string; centavos: number; meio: 'pix' | 'dinheiro'; estado: 'criando_pix' | 'aguardando_pix' | 'pago' | 'encerrado';
  documentos: FiscalDoc[]; operacoes: string[]; criadoEm: number; tentativaEnviada?: boolean; pagamentoId?: string;
  proxima?: number; motivo?: string; cliente?: { nome: string; documento: string }; fiscalPendente?: boolean;
  versaoFiscal?: string;
};

export function prepararPdv(raw: Record<string, any>, catalogo: ItemPdv[], config: Preferencias) {
  if (!['pix', 'dinheiro'].includes(raw.meio)) throw new FiscalError('Escolha Pix ou dinheiro.');
  if (!Array.isArray(raw.itens) || !raw.itens.length || raw.itens.length > 30) throw new FiscalError('Inclua de 1 a 30 itens na venda.');
  const porCodigo = new Map(catalogo.filter(item => item.ativo).map(item => [item.codigo, item]));
  const usados = new Set<string>();
  const itens = raw.itens.map((linha: Record<string, unknown>) => {
    const item = porCodigo.get(str(linha?.codigo, 40)), quantidade = Number(linha?.quantidade), preco = Number(linha?.centavos);
    if (!item || usados.has(item.codigo) || item.versao !== linha.versao || item.centavos !== preco || item.perfil !== linha.perfil) {
      throw new FiscalError('O catálogo mudou. Confira o preço e adicione novamente os itens atualizados.', 409);
    }
    if (!Number.isSafeInteger(quantidade) || quantidade < 1 || quantidade > 9999 || item.centavos <= 0) {
      throw new FiscalError('Confira as quantidades e os preços do carrinho.');
    }
    usados.add(item.codigo);
    const { temFoto, ativo, versao, ...dados } = item;
    return { ...dados, quantidade };
  });
  const mercadorias = itens.filter(item => item.perfil !== 'trilha');
  const servicos = itens.filter(item => item.perfil === 'trilha');
  const subtotal = (linhas: typeof itens) => linhas.reduce((total, item) => total + item.quantidade * item.centavos, 0);
  const centavos = subtotal(itens);
  if (centavos > 1_000_000_000) throw new FiscalError('O total da venda ultrapassa o limite do painel.');
  const nome = str(raw.cliente?.nome, 120), documento = digits(raw.cliente?.documento);
  const cliente = nome || documento ? { nome, documento } : undefined;
  if ((raw.meio === 'pix' || cliente) && (!nome || !documentoValido(documento))) {
    throw new FiscalError('Informe nome e CPF ou CNPJ válidos para identificar o cliente.');
  }
  const empresa = documento.length === 14;
  const identificar = raw.identificar === true || empresa || subtotal(mercadorias) >= 1_000_000;
  if (identificar && !cliente) throw new FiscalError('Informe os dados do cliente para emitir esta nota.');
  const documentos: FiscalDoc[] = [];
  if (servicos.length) documentos.push(montarDocumento({ modelo: 'nfse', ambiente: 'producao', centavos: subtotal(servicos),
    tomadorNaoIdentificado: !identificar, ...(identificar ? cliente : {}), competencia: diaDaAgendaFiscal().slice(0, 7),
    descricao: servicos.map(item => `${item.quantidade} × ${item.descricao}`).join('\n') }, config));
  if (mercadorias.length) documentos.push(montarDocumento({ modelo: empresa ? 'nfe' : 'nfce', ambiente: 'producao',
    itens: mercadorias, classificacaoConferida: true, ...(identificar ? cliente : {}), endereco: raw.endereco,
    ie: raw.ie, ieTipo: raw.ieTipo, pagamento: raw.meio }, config, 1, raw.meio === 'pix'));
  return { centavos, documentos, cliente };
}

class AsaasPdvError extends FiscalError {
  constructor(readonly seguroRejeitado: boolean, mensagem: string) { super(mensagem, seguroRejeitado ? 409 : 503); }
}

async function comandoAsaas(path: string, body: Record<string, unknown>) {
  const key = process.env.ASAAS_API_KEY?.trim();
  if (!key) throw new AsaasPdvError(true, 'A conexão com o Asaas está indisponível.');
  const response = await fetch(`https://api.asaas.com/v3/${path}`, { method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', accept: 'application/json', access_token: key, 'User-Agent': 'Vagafogo-Fiscal/1.0' },
    signal: AbortSignal.timeout(10_000), redirect: 'error' }).catch(() => null);
  if (!response?.ok) throw new AsaasPdvError([400, 401, 403, 422].includes(response?.status ?? 0), 'O Asaas não confirmou a criação do Pix.');
  return response.json();
}

const mensagemAsaas = 'Não foi possível consultar o Pix no Asaas.';
const vendaRef = (db: FirebaseFirestore.Firestore, id: string) => db.collection(COLECAO).doc(id);

export async function registrarVendaPdv(raw: Record<string, any>, uid: string) {
  const id = raw.id, meio = raw.meio;
  if (!idValido(id) || raw.confirmado !== true || (meio !== 'pix' && meio !== 'dinheiro')) throw new FiscalError('Confirme a venda antes de concluir.');
  const db = dbFiscal(), ref = vendaRef(db, id);
  const assinatura = createHash('sha256').update(JSON.stringify(raw)).digest('hex');
  const conferirRepeticao = (venda: Venda) => {
    if (venda.uid !== uid || venda.assinatura !== assinatura) throw new FiscalError('Esta referência já foi usada. Abra a venda registrada.', 409);
  };
  const existente = (await ref.get()).data() as Venda | undefined;
  if (existente) { conferirRepeticao(existente); return { id }; }
  const [catalogo, config] = await Promise.all([catalogoPdv(db), configFiscal()]);
  const { centavos, documentos, cliente } = prepararPdv(raw, catalogo, config);
  const versaoFiscal = versaoConfigFiscal(config);
  await Promise.all(documentos.map(async doc => {
    const serie = await prontidaoDocumento(doc.modelo, doc.ambiente);
    if (serie !== undefined) doc.payload.serie = serie;
  }));
  const operacoes = await db.runTransaction(async tx => {
    const atual = (await tx.get(ref)).data() as Venda | undefined;
    if (atual) { conferirRepeticao(atual); return []; }
    const agora = Date.now();
    const ids = meio === 'dinheiro' ? enfileirarDocumentosPdv(tx, db, `PDV-${id}`, documentos, uid, versaoFiscal) : [];
    const venda: Venda = { uid, assinatura, centavos, meio, estado: meio === 'dinheiro' ? 'pago' : 'criando_pix', operacoes: ids, criadoEm: agora,
      versaoFiscal, documentos: meio === 'dinheiro' ? [] : documentos,
      ...(meio === 'pix' && cliente ? { cliente, proxima: agora } : {}) };
    tx.create(ref, venda);
    return ids;
  });
  for (const operacao of operacoes) void processarOperacaoFiscal(operacao).catch(() => undefined);
  if (meio === 'pix') void processarPixPdv(id).catch(() => undefined);
  return { id };
}

async function localizarCobranca(referencia: string) {
  const pagina = await consultarAsaasFiscal(`payments?externalReference=${encodeURIComponent(referencia)}&limit=2`, mensagemAsaas);
  const dados = Array.isArray(pagina.data) ? pagina.data.filter(p => p.externalReference === referencia && p.deleted !== true) : [];
  if (dados.length > 1) throw new FiscalError('Há mais de uma cobrança vinculada à venda. Confira no Asaas.', 409);
  return dados[0];
}

async function clientePix(cliente: NonNullable<Venda['cliente']>) {
  const pagina = await consultarAsaasFiscal(`customers?cpfCnpj=${encodeURIComponent(cliente.documento)}&limit=10`, mensagemAsaas);
  const atual = Array.isArray(pagina.data) ? pagina.data.find(c => c.deleted !== true && digits(c.cpfCnpj) === cliente.documento && safeId(c.id)) : undefined;
  if (atual) return atual.id as string;
  const novo = await comandoAsaas('customers', { name: cliente.nome, cpfCnpj: cliente.documento, notificationDisabled: true });
  if (!safeId(novo.id)) throw new AsaasPdvError(false, 'Não foi possível identificar o cliente no Asaas.');
  return novo.id;
}

async function iniciarCobrancaPdv(db: FirebaseFirestore.Firestore, id: string, venda: Venda, referencia: string) {
  const ref = vendaRef(db, id);
  const existente = await localizarCobranca(referencia);
  if (existente || venda.tentativaEnviada) return existente;
  if (!venda.cliente) throw new FiscalError('Dados do cliente indisponíveis para o Pix.', 409);
  let customer: string;
  try { customer = await clientePix(venda.cliente); }
  catch (error) {
    if (error instanceof AsaasPdvError && error.seguroRejeitado) {
      await ref.update({ estado: 'encerrado', motivo: 'O Asaas não aceitou o cadastro do cliente. Confira os dados.',
        proxima: FieldValue.delete(), cliente: FieldValue.delete(), documentos: [] });
    }
    throw error;
  }
  // O marcador é persistido antes do POST. Depois de um retorno ambíguo, só consultamos a mesma referência.
  const autorizado = await db.runTransaction(async tx => {
    const atual = (await tx.get(ref)).data() as Venda | undefined;
    if (!atual || atual.tentativaEnviada || atual.estado !== 'criando_pix') return false;
    tx.update(ref, { tentativaEnviada: true });
    return true;
  });
  if (!autorizado) return undefined;
  try {
    return await comandoAsaas('payments', { customer, billingType: 'PIX', value: venda.centavos / 100,
      dueDate: diaDaAgendaFiscal(), description: 'Venda de balcão Vagafogo', externalReference: referencia });
  } catch (error) {
    if (error instanceof AsaasPdvError && error.seguroRejeitado) {
      await ref.update({ estado: 'encerrado', motivo: 'O Asaas recusou a cobrança. Confira o cadastro e inicie uma nova venda.',
        proxima: FieldValue.delete(), cliente: FieldValue.delete(), documentos: [] });
    }
    throw error;
  }
}

function comVinculoPix(doc: FiscalDoc, vinculo: NonNullable<Awaited<ReturnType<typeof obterVinculoReserva>>>): FiscalDoc {
  const pagamentos = doc.payload.pagamentos as Record<string, unknown>[];
  return { ...doc, payload: { ...doc.payload, pagamentos: pagamentos.map(pagamento => ({ ...pagamento,
    cartao: { integracao: 1, cnpj_credenciadora: vinculo.cnpj, autorizacao: vinculo.autorizacao } })) } };
}

// Vendas Pix abertas antes de salvar a versão precisam conferir os dados fiscais gravados antes de entrar na fila.
function documentoLegadoConfere(doc: FiscalDoc, config: Preferencias, catalogo: Map<string, ItemPdv>) {
  if (doc.modelo === 'nfse') {
    const { trilha } = config;
    const dados = doc.payload.configuracao as Record<string, unknown>;
    return trilha.aprovada && (doc.payload.configuracao_id ?? '') === trilha.configuracaoId &&
      dados.codigo_servico === trilha.servico && dados.codigo_cnae === trilha.cnae && dados.codigo_nbs === trilha.nbs &&
      dados.iss_retido === (trilha.semRetencao ? false : undefined);
  }
  const itens = doc.payload.itens as { codigo: string; ncm: string; cfop: string; cest?: string;
    icms: { orig: number; CSOSN: string }; pis: { CST: string }; cofins: { CST: string } }[];
  return itens.every(linha => {
    const item = catalogo.get(linha.codigo);
    if (!item || item.perfil === 'trilha' || (item.perfil === 'brunch' && !config.brunch.aprovada)) return false;
    try {
      const trib = produtoFiscal(item.perfil === 'brunch' ? config.brunch : item, item.perfil === 'balcao');
      return linha.ncm === trib.ncm && linha.cfop === trib.cfop && (linha.cest ?? '') === trib.cest &&
        linha.icms.orig === Number(trib.origem) && linha.icms.CSOSN === trib.csosn && linha.pis.CST === trib.pis && linha.cofins.CST === trib.cofins;
    } catch (error) {
      if (error instanceof FiscalError) return false;
      throw error;
    }
  });
}

export async function processarPixPdv(id: string, notificacaoId?: string) {
  const db = dbFiscal(), ref = vendaRef(db, id), referencia = `PDV-${id}`;
  const venda = await db.runTransaction(async tx => {
    const atual = (await tx.get(ref)).data() as Venda | undefined;
    if (!atual || atual.meio !== 'pix' || atual.estado === 'encerrado' || (!notificacaoId && atual.estado === 'pago' && !atual.fiscalPendente)
      || (!notificacaoId && Number(atual.proxima) > Date.now())) return undefined;
    const idade = Date.now() - atual.criadoEm;
    const espera = idade > 24 * 60 * 60_000 ? 15 * 60_000 : idade > 15 * 60_000 ? 60_000 : ESPERA;
    if (atual.estado !== 'pago' || atual.fiscalPendente) tx.update(ref, { proxima: Date.now() + espera });
    return atual;
  });
  if (!venda) return;
  const pagamentoId = venda.pagamentoId ?? notificacaoId;
  const cobranca = pagamentoId && safeId(pagamentoId) && pagamentoId.startsWith('pay_')
    ? await consultarAsaasFiscal(`payments/${pagamentoId}`, mensagemAsaas) : await iniciarCobrancaPdv(db, id, venda, referencia);
  if (!cobranca || !safeId(cobranca.id) || !cobranca.id.startsWith('pay_') || (pagamentoId && cobranca.id !== pagamentoId)
    || cobranca.billingType !== 'PIX' || cobranca.externalReference !== referencia || centavosDaReserva(cobranca.value) !== venda.centavos) return;
  const encerrado = cobranca.deleted === true || ['REFUNDED', 'CHARGEBACK_REQUESTED', 'CHARGEBACK_DISPUTE'].includes(cobranca.status)
    || (Array.isArray(cobranca.refunds) && cobranca.refunds.length > 0);
  if (encerrado) {
    await db.runTransaction(async tx => {
      const atual = (await tx.get(ref)).data() as Venda | undefined;
      if (atual && atual.estado !== 'encerrado') tx.update(ref, { estado: 'encerrado', cliente: FieldValue.delete(), documentos: [],
        proxima: FieldValue.delete(), fiscalPendente: FieldValue.delete(), motivo: 'Cobrança cancelada ou estornada no Asaas. Confira os documentos vinculados.' });
    });
    return;
  }
  if (!STATUS_PAGOS.includes(cobranca.status)) {
    await db.runTransaction(async tx => {
      const atual = (await tx.get(ref)).data() as Venda | undefined;
      if (atual?.estado === 'criando_pix') tx.update(ref, { pagamentoId: cobranca.id, estado: 'aguardando_pix', cliente: FieldValue.delete() });
    });
    return;
  }
  const vinculo = venda.documentos.some(nota => nota.modelo !== 'nfse') ? await obterVinculoReserva(cobranca.id, {
    centavos: venda.centavos, billingType: 'PIX', ...(safeId(cobranca.pixTransaction) ? { pixTransaction: cobranca.pixTransaction } : {}),
  }).catch(() => undefined) : undefined;
  const catalogoLegado = !venda.versaoFiscal && vinculo ? await catalogoPdv(db) : [];
  const itensLegados = new Map(catalogoLegado.map(item => [item.codigo, item]));
  const ids = await db.runTransaction(async tx => {
    const atual = (await tx.get(ref)).data() as Venda | undefined;
    if (!atual || atual.estado === 'encerrado' || (atual.pagamentoId && atual.pagamentoId !== cobranca.id)) return [];
    const prontos = atual.documentos.flatMap(doc => doc.modelo === 'nfse' ? [doc] : vinculo ? [comVinculoPix(doc, vinculo)] : []);
    const regrasLegadas = !atual.versaoFiscal && prontos.length ? lerConfig((await tx.get(configRef(db))).data()) : undefined;
    const operacoes = prontos.flatMap(doc => {
      const versao = regrasLegadas && documentoLegadoConfere(doc, regrasLegadas, itensLegados) ? versaoConfigFiscal(regrasLegadas) : atual.versaoFiscal;
      return enfileirarDocumentosPdv(tx, db, referencia, [doc], atual.uid, versao ?? '');
    });
    const restantes = atual.documentos.filter(doc => !vinculo && doc.modelo !== 'nfse');
    tx.update(ref, { operacoes: [...atual.operacoes, ...operacoes], documentos: restantes, estado: 'pago', pagamentoId: cobranca.id, cliente: FieldValue.delete(),
      motivo: restantes.length ? 'Pix recebido. A nota de produto aguarda os dados fiscais do comprovante Asaas.' : FieldValue.delete(),
      fiscalPendente: restantes.length > 0, ...(restantes.length ? {} : { proxima: FieldValue.delete() }) });
    return operacoes;
  });
  for (const operacao of ids) void processarOperacaoFiscal(operacao).catch(() => undefined);
}

const dadosPublicos = (id: string, venda: Venda) => ({ id, referenciaVenda: `PDV-${id}`, centavos: venda.centavos,
  criadoEm: venda.criadoEm, estado: venda.estado, meio: venda.meio, motivo: venda.motivo, fiscalPendente: venda.fiscalPendente === true });

export async function consultarVendaPdv(id: string, incluirQr: boolean) {
  const db = dbFiscal();
  const venda = (await vendaRef(db, id).get()).data() as Venda | undefined;
  if (!venda) throw new FiscalError('Venda de balcão não encontrada.', 404);
  const documentos = await operacoesDoPdv(db, venda.operacoes);
  const base = { ...dadosPublicos(id, venda), documentos };
  if (!incluirQr || venda.estado !== 'aguardando_pix' || !venda.pagamentoId) return base;
  const resposta = await consultarAsaasFiscal(`payments/${venda.pagamentoId}/pixQrCode`, mensagemAsaas).catch(() => undefined);
  if (!resposta) return base;
  const imagem = str(resposta.encodedImage, 75_000), codigo = str(resposta.payload, 1500);
  if (!imagem || !codigo || !/^[A-Za-z0-9+/]+={0,2}$/.test(imagem)) return base;
  return { ...base, pix: { imagem, codigo, expiraEm: str(resposta.expirationDate, 45) } };
}

export async function listarVendasPdv() {
  const pagina = await dbFiscal().collection(COLECAO).orderBy('criadoEm', 'desc').limit(30).get();
  return pagina.docs.map(doc => dadosPublicos(doc.id, doc.data() as Venda));
}

export function iniciarFilaPdv() {
  let executando = false;
  const consultar = async () => {
    if (executando || !process.env.ASAAS_API_KEY) return;
    executando = true;
    try {
      const fila = await dbFiscal().collection(COLECAO).where('proxima', '<=', Date.now()).orderBy('proxima').limit(20).get();
      await Promise.allSettled(fila.docs.map(doc => processarPixPdv(doc.id)));
    } catch { /* O agendamento seguinte retoma a consulta. */ }
    finally { executando = false; }
  };
  setInterval(() => void consultar(), ESPERA).unref();
}
