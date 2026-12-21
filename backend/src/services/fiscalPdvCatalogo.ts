import { createHash } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import type { ReferenciaCatalogo } from './fiscalCatalogo';
import { FiscalError, produtoFiscal, str } from './fiscalDocument';
import { dbFiscal } from './fiscalWorkflow';

const COLECAO = '_fiscal_pdv_catalogo';
const CAMPOS_FISCAIS = ['ncm', 'cfop', 'origem', 'csosn', 'pis', 'cofins', 'cest'] as const;
export type ItemPdv = ReferenciaCatalogo & { ativo: boolean; temFoto: boolean; versao: number };
const refDoItem = (db: FirebaseFirestore.Firestore, codigo: string) => db.collection(COLECAO)
  .doc(createHash('sha256').update(codigo).digest('hex'));

export async function catalogoPdv(db = dbFiscal()) {
  const [importado, editado] = await Promise.all([
    db.collection('_fiscal_config').doc('catalogo').get(),
    db.collection(COLECAO).select('item').get(),
  ]);
  const itens = new Map<string, ItemPdv>();
  const originais = importado.get('itens');
  for (const item of (Array.isArray(originais) ? originais as ReferenciaCatalogo[] : [])) {
    itens.set(item.codigo, { ...item, ativo: item.ativo !== false, temFoto: false, versao: 0 });
  }
  for (const doc of editado.docs) {
    const item = doc.get('item') as ItemPdv;
    itens.set(item.codigo, item);
  }
  return [...itens.values()].sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt-BR'));
}

function validarFoto(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 400_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new FiscalError('Anexe uma foto em JPEG de até 300 KB.');
  }
  const bytes = Buffer.from(raw, 'base64');
  if (bytes.length < 20 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255
    || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217) {
    throw new FiscalError('A imagem não é um JPEG válido.');
  }
  return raw;
}

export async function salvarItemPdv(raw: Record<string, unknown>) {
  const db = dbFiscal(), codigo = str(raw.codigo, 40), descricao = str(raw.descricao);
  const centavos = Number(raw.centavos), perfil = raw.perfil, versao = raw.versao;
  if (!codigo || !descricao || (perfil !== 'balcao' && perfil !== 'brunch' && perfil !== 'trilha')
    || !Number.isSafeInteger(centavos) || centavos <= 0 || centavos > 1_000_000_000 || typeof raw.ativo !== 'boolean'
    || !Number.isSafeInteger(versao)) throw new FiscalError('Preencha código, nome, tipo e preço do item.');
  const tributos = Object.fromEntries(CAMPOS_FISCAIS.map(campo => [campo, str(raw[campo], 10)])) as Pick<ItemPdv, (typeof CAMPOS_FISCAIS)[number]>;
  if (perfil === 'balcao' && raw.ativo) produtoFiscal(tributos, true);
  const foto = raw.foto === null || raw.foto === undefined ? raw.foto : validarFoto(raw.foto);
  const ref = refDoItem(db, codigo);
  return db.runTransaction(async tx => {
    const anterior = (await tx.get(ref)).get('item') as ItemPdv | undefined;
    if ((anterior?.versao ?? 0) !== versao) throw new FiscalError('O cadastro mudou em outra sessão. Atualize o catálogo e abra o item novamente.', 409);
    if (raw.novo === true) {
      const importado = (await tx.get(db.collection('_fiscal_config').doc('catalogo'))).get('itens');
      if (anterior || (Array.isArray(importado) && importado.some(item => item.codigo === codigo))) {
        throw new FiscalError('Este código já está cadastrado. Abra o item existente para editar.', 409);
      }
    }
    const item: ItemPdv = { ...tributos, codigo, descricao, perfil, centavos, unidade: str(raw.unidade, 6).toUpperCase() || 'UN',
      ativo: raw.ativo as boolean, versao: (anterior?.versao ?? 0) + 1,
      temFoto: foto === undefined ? anterior?.temFoto === true : foto !== null };
    tx.set(ref, { item, ...(foto === undefined ? {} : { foto: foto ?? FieldValue.delete() }) }, { merge: true });
    return item;
  });
}

export async function consultarFotoPdv(codigo: string, versao: number) {
  const snap = await refDoItem(dbFiscal(), codigo).get();
  const foto = snap.get('foto');
  if (snap.get('item.versao') !== versao || typeof foto !== 'string') throw new FiscalError('Foto indisponível.', 404);
  return Buffer.from(foto, 'base64');
}
