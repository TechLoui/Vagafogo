import type { Router, Request, Response } from 'express';
import { exigirAdminFiscal, FISCAL_ACCESS_COLLECTION, fiscalEmail, obterIdentidadeFiscal, perfilDaEquipeFiscal } from '../middleware/fiscalAuth';
import { obterAuthAdmin } from '../services/firebaseAdmin';
import { lerCatalogoCPlug } from '../services/fiscalCatalogo';
import { digits, documentoValido, FiscalError, lerPreferencias, safeId, str, validarEndereco } from '../services/fiscalDocument';
import { confirmarCaixaTeste, consultarCaixaTeste, consultarResumoFiscal, criarPreviaCaixaTeste, confirmarPrevia, configFiscal, configRef, criarPrevia, dbFiscal, lerConfig,
  listarOperacoes, listarOperacoesResumoFiscal, processarOperacaoFiscal, verificarOperacao } from '../services/fiscalWorkflow';
import { consultarNotasDev, seriesProducaoNotasDev } from '../services/notasDev';
import { fiscalDraftRef, listarRascunhos, salvarRascunho, excluirRascunho } from '../services/fiscalDrafts';
import { listarReservasFiscais, revisarReservaFiscal } from '../services/fiscalReservas';
import { catalogoPdv, consultarFotoPdv, salvarItemPdv } from '../services/fiscalPdvCatalogo';
import { consultarVendaPdv, listarVendasPdv, registrarVendaPdv } from '../services/fiscalPdv';

const wrap = (handler: (req: Request, res: Response) => Promise<unknown>) => async (req: Request, res: Response) => {
  try { await handler(req, res); }
  catch (error) {
    const known = error instanceof FiscalError;
    res.status(known ? error.status : 503).json({ error: known ? error.message : 'A operação fiscal está temporariamente indisponível.' });
  }
};
const validaId = (raw: unknown) => {
  if (!safeId(raw)) throw new FiscalError('Identificador inválido.');
  return raw;
};
const conferirGestaoDoPerfil = (res: Response, ...roles: ('admin_fiscal' | 'contador')[]) => {
  if (obterIdentidadeFiscal(res).role !== 'admin' && roles.includes('admin_fiscal')) {
    throw new FiscalError('Apenas um administrador da Vagafogo pode alterar alguém com perfil de administrador fiscal.', 403);
  }
};
export function montarRotasEmissaoFiscal(router: Router) {
  router.get('/acessos', exigirAdminFiscal, wrap(async (_req, res) => {
    const snapshot = await dbFiscal().collection(FISCAL_ACCESS_COLLECTION).limit(100).get();
    res.json({ acessos: snapshot.docs.map(doc => ({ uid: doc.id, email: doc.get('email'), ativo: doc.get('active') === true, role: perfilDaEquipeFiscal(doc.get('role')) })) });
  }));
  router.put('/acessos', exigirAdminFiscal, wrap(async (req, res) => {
    const auth = obterAuthAdmin();
    if (!auth) throw new FiscalError('Cadastro de acesso indisponível.', 503);
    const email = fiscalEmail(req.body?.email);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FiscalError('Informe um e-mail válido.');
    const db = dbFiscal();
    const requestedRole = req.body?.role;
    if (requestedRole !== undefined && requestedRole !== 'admin_fiscal' && requestedRole !== 'contador') throw new FiscalError('Perfil fiscal inválido.');
    if (requestedRole) conferirGestaoDoPerfil(res, requestedRole);
    let criado = false;
    const account = await auth.getUserByEmail(email).catch(async error => {
      if (error?.code !== 'auth/user-not-found') throw error;
      const password = req.body?.senha;
      if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
        throw new FiscalError('Para uma conta nova, informe uma senha inicial com 8 a 128 caracteres.');
      }
      try {
        const user = await auth.createUser({ email, password });
        criado = true;
        return user;
      } catch (error) {
        if ((error as { code?: string }).code === 'auth/email-already-exists') throw new FiscalError('A conta foi cadastrada em outra sessão. Confira o e-mail e tente novamente.', 409);
        throw error;
      }
    });
    if (account.disabled) throw new FiscalError('Esta conta está desativada.', 409);
    const ref = db.collection(FISCAL_ACCESS_COLLECTION).doc(account.uid);
    const result = await db.runTransaction(async tx => {
      const previous = (await tx.get(ref)).data();
      const previousRole = perfilDaEquipeFiscal(previous?.role);
      const role = requestedRole ?? previousRole;
      conferirGestaoDoPerfil(res, previousRole, role);
      if (previous?.active === true && role !== previousRole) throw new FiscalError('Esta conta está ativa. Use Alterar perfil para mudar o acesso.', 409);
      const verifyEmail = !criado && previous?.verifyEmail !== false;
      tx.set(ref, { email, active: true, verifyEmail, role, changedBy: obterIdentidadeFiscal(res).uid, changedAt: Date.now() });
      return { uid: account.uid, email, ativo: true, role, criado, verificacaoPendente: verifyEmail && !account.emailVerified };
    });
    res.json(result);
  }));
  router.patch('/acessos/:id', exigirAdminFiscal, wrap(async (req, res) => {
    const role = req.body?.role;
    if (role !== 'admin_fiscal' && role !== 'contador') throw new FiscalError('Perfil fiscal inválido.');
    const db = dbFiscal();
    const ref = db.collection(FISCAL_ACCESS_COLLECTION).doc(validaId(req.params.id));
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (!current?.active) throw new FiscalError('Acesso fiscal ativo não encontrado.', 404);
      conferirGestaoDoPerfil(res, perfilDaEquipeFiscal(current.role), role);
      tx.update(ref, { role, changedBy: obterIdentidadeFiscal(res).uid, changedAt: Date.now() });
    });
    res.json({ uid: ref.id, role });
  }));
  router.delete('/acessos/:id', exigirAdminFiscal, wrap(async (req, res) => {
    const db = dbFiscal();
    const ref = db.collection(FISCAL_ACCESS_COLLECTION).doc(validaId(req.params.id));
    await db.runTransaction(async tx => {
      const current = (await tx.get(ref)).data();
      if (!current) throw new FiscalError('Acesso fiscal não encontrado.', 404);
      conferirGestaoDoPerfil(res, perfilDaEquipeFiscal(current.role));
      tx.update(ref, { active: false, changedBy: obterIdentidadeFiscal(res).uid, changedAt: Date.now() });
    });
    res.sendStatus(204);
  }));
  router.get('/rascunhos', wrap(async (_req, res) => {
    res.json({ rascunhos: await listarRascunhos(dbFiscal()) });
  }));
  router.get('/rascunhos/:id', wrap(async (req, res) => {
    const doc = await fiscalDraftRef(dbFiscal(), validaId(req.params.id)).get();
    if (!doc.exists) throw new FiscalError('Rascunho não encontrado.', 404);
    const { dados, versao } = doc.data()!;
    res.json({ id: doc.id, dados, versao });
  }));
  router.post('/rascunhos', wrap(async (req, res) => {
    res.status(201).json(await salvarRascunho(dbFiscal(), obterIdentidadeFiscal(res).uid, req.body));
  }));
  router.put('/rascunhos/:id', wrap(async (req, res) => {
    res.json(await salvarRascunho(dbFiscal(), obterIdentidadeFiscal(res).uid, req.body, validaId(req.params.id)));
  }));
  router.delete('/rascunhos/:id', wrap(async (req, res) => {
    await excluirRascunho(dbFiscal(), validaId(req.params.id), Number(req.query.versao));
    res.sendStatus(204);
  }));
  router.get('/emissao/configuracao', wrap(async (_req, res) => {
    res.json({ config: await configFiscal() });
  }));
  router.put('/emissao/configuracao', wrap(async (req, res) => {
    const db = dbFiscal(), uid = obterIdentidadeFiscal(res).uid;
    const previous = await configFiscal();
    const input = req.body || {};
    const config = lerPreferencias(input);
    const saved = await db.runTransaction(async tx => {
      const ref = configRef(db);
      const old = lerConfig((await tx.get(ref)).data());
      if (JSON.stringify(previous) !== JSON.stringify(old)) throw new FiscalError('Outra pessoa alterou a configuração. Atualize o painel.', 409);
      tx.set(ref, { ...config, atualizadoEm: Date.now(), atualizadoPor: uid });
      return config;
    });
    res.json({ config: saved });
  }));
  router.get('/emissao/catalogo', wrap(async (_req, res) => {
    const data = (await dbFiscal().collection('_fiscal_config').doc('catalogo').get()).data();
    const itens = Array.isArray(data?.itens) ? data.itens : [];
    res.json({ itens: itens.filter(item => item.ativo !== false), total: itens.length, atualizadoEm: data?.atualizadoEm || null });
  }));
  router.put('/emissao/catalogo', exigirAdminFiscal, wrap(async (req, res) => {
    const itens = lerCatalogoCPlug(req.body?.csv);
    const atualizadoEm = Date.now();
    await dbFiscal().collection('_fiscal_config').doc('catalogo').set({ itens, atualizadoEm, atualizadoPor: obterIdentidadeFiscal(res).uid });
    res.json({ total: itens.length, ativos: itens.filter(item => item.ativo !== false).length, atualizadoEm });
  }));
  router.get('/pdv/catalogo', wrap(async (_req, res) => {
    const itens = await catalogoPdv();
    res.json({ itens: obterIdentidadeFiscal(res).role === 'contador' ? itens.filter(item => item.ativo) : itens });
  }));
  router.put('/pdv/catalogo', exigirAdminFiscal, wrap(async (req, res) => {
    res.json(await salvarItemPdv(req.body || {}));
  }));
  router.get('/pdv/foto', wrap(async (req, res) => {
    const foto = await consultarFotoPdv(str(req.query.codigo, 40), Number(req.query.versao));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type('jpeg').send(foto);
  }));
  router.get('/pdv/vendas', exigirAdminFiscal, wrap(async (_req, res) => {
    res.json({ vendas: await listarVendasPdv() });
  }));
  router.post('/pdv/vendas', exigirAdminFiscal, wrap(async (req, res) => {
    res.status(202).json(await registrarVendaPdv(req.body || {}, obterIdentidadeFiscal(res).uid));
  }));
  router.get('/pdv/vendas/:id', exigirAdminFiscal, wrap(async (req, res) => {
    res.json(await consultarVendaPdv(validaId(req.params.id), req.query.qr === '1'));
  }));
  router.get('/emissao/emitente', wrap(async (_req, res) => {
    const r = await consultarNotasDev('/emitente');
    if (!r.ok) throw new FiscalError('Não foi possível consultar o emitente de produtos.', 409);
    const { emitente: e } = await r.json();
    res.json({ ie: Boolean(e?.ie), crt: e?.crt ?? null, csc: e?.csc_definido === true,
      cscHomologacao: e?.csc_homologacao_definido === true,
      seriesProducao: seriesProducaoNotasDev(e?.series) });
  }));
  router.get('/emissao/pedidos', wrap(async (req, res) => {
    const antes = req.query.antes === undefined ? 0 : Number(req.query.antes);
    if (!Number.isSafeInteger(antes) || antes < 0) throw new FiscalError('Página inválida.');
    res.json(await listarOperacoes(antes));
  }));
  router.get('/emissao/resumo', wrap(async (req, res) => {
    const dias = req.query.dias === undefined ? '7' : req.query.dias;
    if (dias !== '7' && dias !== '30') throw new FiscalError('Escolha um período de 7 ou 30 dias.');
    res.json(await consultarResumoFiscal(dias === '7' ? 7 : 30));
  }));
  router.get('/emissao/resumo/operacoes', wrap(async (req, res) => {
    const { dias = '7', grupo, pagina = '0' } = req.query;
    if (dias !== '7' && dias !== '30') throw new FiscalError('Escolha um período de 7 ou 30 dias.');
    if (grupo !== 'autorizadas' && grupo !== 'emProcessamento' && grupo !== 'revisar') throw new FiscalError('Escolha uma situação válida.');
    if (typeof pagina !== 'string' || !/^\d{1,3}$/.test(pagina)) throw new FiscalError('Página inválida.');
    res.json(await listarOperacoesResumoFiscal(dias === '7' ? 7 : 30, grupo, Number(pagina)));
  }));
  router.get('/emissao/reservas', wrap(async (req, res) => {
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new FiscalError('Página inválida.');
    const id = req.query.id === undefined ? undefined : validaId(req.query.id);
    res.json(await listarReservasFiscais(offset, id));
  }));
  router.post('/emissao/reservas/:id/revisar', exigirAdminFiscal, wrap(async (req, res) => {
    const { instituicao, autorizacao, endereco, competencia } = req.body || {};
    let vinculo: { cnpj: string; autorizacao: string } | undefined;
    if (instituicao !== undefined || autorizacao !== undefined) {
      const cnpj = digits(instituicao);
      const codigo = str(autorizacao, 33);
      if (cnpj.length !== 14 || !documentoValido(cnpj) || !/^[A-Za-z0-9_-]{1,32}$/.test(codigo) || /^\d{13,19}$/.test(codigo)) {
        throw new FiscalError('Confira o CNPJ da instituição e a autorização do comprovante.');
      }
      vinculo = { cnpj, autorizacao: codigo };
    }
    await revisarReservaFiscal(validaId(req.params.id), {
      ...(vinculo ? { vinculo } : {}),
      ...(competencia !== undefined ? { competencia } : {}),
      ...(endereco ? { endereco: validarEndereco(endereco) } : {}),
    });
    res.json({ estado: 'aguardando' });
  }));
  router.post('/emissao/previa', wrap(async (req, res) => {
    res.status(201).json(await criarPrevia(req.body || {}, obterIdentidadeFiscal(res).uid));
  }));
  router.post('/emissao/caixa-teste/previa', wrap(async (req, res) => {
    res.status(201).json(await criarPreviaCaixaTeste(req.body || {}, obterIdentidadeFiscal(res).uid));
  }));
  router.post('/emissao/caixa-teste/confirmar', wrap(async (req, res) => {
    const { token, resultado } = req.body || {};
    if (resultado !== 'aprovado' && resultado !== 'recusado') throw new FiscalError('Selecione o resultado do pagamento de teste.');
    const venda = await confirmarCaixaTeste(validaId(token), obterIdentidadeFiscal(res).uid, resultado);
    res.status(venda.aprovado ? 202 : 200).json({ aprovado: venda.aprovado, vendaId: venda.vendaId });
    for (const id of venda.operacoes) void processarOperacaoFiscal(id).catch(() => undefined);
  }));
  router.get('/emissao/caixa-teste/:id', wrap(async (req, res) => {
    res.json(await consultarCaixaTeste(validaId(req.params.id), obterIdentidadeFiscal(res).uid));
  }));
  router.post('/emissao/confirmar', wrap(async (req, res) => {
    if (req.body?.confirmado !== true) throw new FiscalError('Confirme a revisão antes de enviar.');
    const token = validaId(req.body?.token);
    const identity = obterIdentidadeFiscal(res);
    const id = await confirmarPrevia(token, identity.uid, identity.role !== 'contador');
    res.status(202).json({ id });
    void processarOperacaoFiscal(id).catch(() => undefined);
  }));
  router.post('/emissao/pedidos/:id/verificar', wrap(async (req, res) => {
    res.json(await verificarOperacao(validaId(req.params.id)));
  }));
  router.get('/emissao/documentos/:modelo', wrap(async (req, res) => {
    const { modelo } = req.params;
    if (modelo !== 'nfe' && modelo !== 'nfce') throw new FiscalError('Modelo inválido.');
    const ambiente = req.query.ambiente === 'homologacao' ? 'homologacao' : 'producao';
    if (req.query.antes !== undefined && !/^\d{1,16}$/.test(String(req.query.antes))) throw new FiscalError('Página inválida.');
    const r = await consultarNotasDev(`/${modelo}?ambiente=${ambiente}&limite=20${req.query.antes ? `&antes=${req.query.antes}` : ''}`);
    if (!r.ok) throw new FiscalError('Não foi possível consultar os documentos de produto.', 502);
    res.json(await r.json());
  }));
  router.get('/emissao/documentos/:modelo/:id/:formato', wrap(async (req, res) => {
    const { modelo, formato } = req.params;
    const id = validaId(req.params.id);
    if ((modelo !== 'nfe' && modelo !== 'nfce') || (formato !== 'xml' && formato !== 'pdf')) throw new FiscalError('Formato inválido.');
    const r = await consultarNotasDev(`/${modelo}/${id}/${formato}`);
    if (!r.ok) throw new FiscalError('Documento indisponível no emissor.', 502);
    res.setHeader('Content-Type', formato === 'xml' ? 'application/xml' : 'application/pdf');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${modelo}-${id}.${formato}"`);
    res.send(Buffer.from(await r.arrayBuffer()));
  }));
}
