import { FiscalError, safeId, str } from './fiscalDocument';

const collection = '_fiscal_rascunhos';
export const fiscalDraftRef = (db: FirebaseFirestore.Firestore, id: string) => db.collection(collection).doc(id);
const paymentMethods = ['dinheiro', 'pix', 'pix_estatico', 'cartao_credito', 'cartao_debito', 'boleto'];
const parseRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const fiscalText = (value: unknown, max: number) => {
  const text = str(value, max);
  if (/(?:\d[ -]?){13,19}(?!\d)|\b(?:nmcp_|Bearer\s+)/i.test(text)) {
    throw new FiscalError('Remova números de cartão ou dados sigilosos dos campos de texto do rascunho.');
  }
  return text;
};
const price = (value: unknown) => {
  const text = str(value, 20);
  const decimal = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  if (text && (!/^\d{1,8}(?:\.\d{1,2})?$/.test(decimal))) throw new FiscalError('Confira o valor digitado no rascunho.');
  return { text, centavos: Math.round(Number(decimal) * 100) };
};

export function normalizarRascunho(raw: unknown) {
  const input = parseRecord(raw);
  const { perfil, ambiente, modelo } = input;
  if (!(perfil === 'trilha' || perfil === 'brunch' || perfil === 'balcao') ||
      !(ambiente === 'homologacao' || ambiente === 'producao') ||
      (perfil === 'trilha' ? modelo !== 'nfse' : (modelo !== 'nfce' && modelo !== 'nfe'))) {
    throw new FiscalError('Confira o tipo de venda e o modelo da nota.');
  }
  const referencia = fiscalText(input.referenciaVenda, 80).toUpperCase();
  if (referencia && !/^[A-Z0-9][A-Z0-9_.-]{0,79}$/.test(referencia)) throw new FiscalError('Use letras, números, ponto, traço ou sublinhado na referência.');
  const pagamento = str(input.pagamento, 24);
  const source = Array.isArray(input.linhas) && perfil !== 'trilha' ? input.linhas : [];
  if (source.length > 30) throw new FiscalError('O rascunho aceita até 30 itens.');
  let centavos = 0;
  const linhas = source.map(rawLine => {
    const line = parseRecord(rawLine);
    const unit = price(line.preco);
    const quantidade = str(line.quantidade, 5);
    if (quantidade && !/^[1-9]\d{0,3}$/.test(quantidade)) throw new FiscalError('Confira a quantidade dos produtos.');
    centavos += unit.centavos * Number(quantidade);
    return {
      perfil: line.perfil === 'brunch' || line.perfil === 'balcao' ? line.perfil : perfil,
      codigo: fiscalText(line.codigo, 40), descricao: fiscalText(line.descricao, 120), preco: unit.text, quantidade,
      unidade: str(line.unidade, 6), ncm: str(line.ncm, 8), cfop: str(line.cfop, 4), csosn: str(line.csosn, 3),
      origem: str(line.origem, 1), pis: str(line.pis, 2), cofins: str(line.cofins, 2), cest: str(line.cest, 7),
    };
  });
  const servico = price(perfil === 'trilha' ? input.valorServico : '');
  if (perfil === 'trilha') centavos = servico.centavos;
  const competencia = str(input.competencia, 7);
  return { dados: {
    perfil, modelo, ambiente, linhas, descricao: perfil === 'trilha' ? fiscalText(input.descricao, 300) : '',
    valorServico: servico.text, competencia: /^\d{4}-(0[1-9]|1[0-2])$/.test(competencia) ? competencia : '',
    pagamento: paymentMethods.includes(pagamento) ? pagamento : 'dinheiro', referenciaVenda: referencia,
  }, centavos };
}

export type DraftLink = { id: string; versao: number };
export function lerReferenciaRascunho(value: unknown): DraftLink | null {
  if (value == null) return null;
  const { id, versao } = parseRecord(value);
  if (!safeId(id) || typeof versao !== 'number' || !Number.isSafeInteger(versao) || versao < 1) throw new FiscalError('Rascunho inválido.');
  return { id, versao };
}

export function conferirVersaoRascunho(current: FirebaseFirestore.DocumentData | undefined, versao: number) {
  if (!current || current.versao !== versao) throw new FiscalError('O rascunho mudou ou já foi usado. Reabra a lista antes de continuar.', 409);
}

export async function listarRascunhos(db: FirebaseFirestore.Firestore) {
  const snapshot = await db.collection(collection).orderBy('atualizadoEm', 'desc').limit(50).get();
  return snapshot.docs.map(doc => {
    const { dados, centavos, versao, atualizadoEm } = doc.data();
    return { id: doc.id, perfil: dados.perfil, modelo: dados.modelo, ambiente: dados.ambiente,
      referenciaVenda: dados.referenciaVenda, centavos, versao, atualizadoEm };
  });
}

export async function salvarRascunho(db: FirebaseFirestore.Firestore, uid: string, raw: unknown, id?: string) {
  const { dados, versao } = parseRecord(raw);
  const normalized = normalizarRascunho(dados);
  const ref = id ? fiscalDraftRef(db, id) : db.collection(collection).doc();
  return db.runTransaction(async tx => {
    const previous = id ? (await tx.get(ref)).data() : undefined;
    const previousVersion = Number(versao);
    if (id) conferirVersaoRascunho(previous, previousVersion);
    const nextVersion = id ? previousVersion + 1 : 1;
    tx.set(ref, { ...normalized, versao: nextVersion, atualizadoEm: Date.now(), atualizadoPor: uid, criadoPor: previous?.criadoPor ?? uid });
    return { id: ref.id, versao: nextVersion };
  });
}

export async function excluirRascunho(db: FirebaseFirestore.Firestore, id: string, versao: number) {
  const ref = fiscalDraftRef(db, id);
  await db.runTransaction(async tx => {
    conferirVersaoRascunho((await tx.get(ref)).data(), versao);
    tx.delete(ref);
  });
}
