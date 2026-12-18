import type { Router, Request, Response } from 'express';
import { obterIdentidadeAdminCrm } from '../middleware/crmAdminAuth';
import { lerCatalogoCPlug } from '../services/fiscalCatalogo';
import { FiscalError, lerPreferencias, safeId } from '../services/fiscalDocument';
import { confirmarPrevia, configFiscal, configRef, criarPrevia, dbFiscal, lerConfig,
  listarOperacoes, processarOperacaoFiscal, verificarOperacao } from '../services/fiscalWorkflow';
import { consultarNotasDev, seriesProducaoNotasDev } from '../services/notasDev';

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
export function montarRotasEmissaoFiscal(router: Router) {
  router.get('/emissao/configuracao', wrap(async (_req, res) => {
    res.json({ config: await configFiscal() });
  }));
  router.put('/emissao/configuracao', wrap(async (req, res) => {
    const db = dbFiscal(), uid = obterIdentidadeAdminCrm(res).uid;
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
    res.json({ itens: Array.isArray(data?.itens) ? data.itens : [], atualizadoEm: data?.atualizadoEm || null });
  }));
  router.put('/emissao/catalogo', wrap(async (req, res) => {
    const itens = lerCatalogoCPlug(req.body?.csv);
    const atualizadoEm = Date.now();
    await dbFiscal().collection('_fiscal_config').doc('catalogo').set({ itens, atualizadoEm, atualizadoPor: obterIdentidadeAdminCrm(res).uid });
    res.json({ total: itens.length, atualizadoEm });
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
  router.post('/emissao/previa', wrap(async (req, res) => {
    res.status(201).json(await criarPrevia(req.body || {}, obterIdentidadeAdminCrm(res).uid));
  }));
  router.post('/emissao/confirmar', wrap(async (req, res) => {
    if (req.body?.confirmado !== true) throw new FiscalError('Confirme a revisão antes de enviar.');
    const token = validaId(req.body?.token);
    const id = await confirmarPrevia(token, obterIdentidadeAdminCrm(res).uid);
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
