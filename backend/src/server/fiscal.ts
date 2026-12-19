import { Router } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { exigirAcessoFiscal, obterIdentidadeFiscal } from "../middleware/fiscalAuth";
import { consultarNotasDev } from "../services/notasDev";
import { montarRotasEmissaoFiscal } from "./fiscalEmissao";

export const fiscalRouter = Router();
fiscalRouter.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
fiscalRouter.use(exigirAcessoFiscal);
export { consultarNotasDev };
montarRotasEmissaoFiscal(fiscalRouter);

fiscalRouter.get('/acesso', (_req, res) => {
  const { uid, role } = obterIdentidadeFiscal(res);
  res.json({ uid, role });
});

fiscalRouter.get("/status", async (_req, res) => {
  const configurado = Boolean(process.env.NOTAS_DEV_API_KEY?.trim() && process.env.NOTAS_DEV_EMPRESA_ID?.trim());
  res.json({ configurado, ambiente: process.env.NOTAS_DEV_API_KEY?.startsWith("nmcp_test_") ? "teste" : "producao" });
});

fiscalRouter.get("/:recurso", async (req, res) => {
  const recurso = req.params.recurso;
  if (!["notas", "saldo", "prontidao", "certificado"].includes(recurso)) { res.sendStatus(404); return; }
  const query = new URLSearchParams();
  if (recurso === "notas") {
    const { status, competencia, offset, ambiente } = req.query;
    if (status !== undefined && (typeof status !== "string" || !["emitida", "rejeitada", "pendente", "cancelada", "erro"].includes(status))) {
      res.status(400).json({ error: "Situação inválida." }); return;
    }
    if (competencia !== undefined && (typeof competencia !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(competencia))) {
      res.status(400).json({ error: "Competência inválida." }); return;
    }
    if (offset !== undefined && (typeof offset !== "string" || !/^\d{1,7}$/.test(offset))) {
      res.status(400).json({ error: "Página inválida." }); return;
    }
    if (status) query.set("status", String(status));
    if (competencia) query.set("competencia", String(competencia));
    if (ambiente === "producao" || ambiente === "homologacao") query.set("ambiente", ambiente);
    query.set("offset", String(offset || 0)); query.set("limite", "20");
  }
  try {
    const upstream = await consultarNotasDev(`/${recurso}${query.size ? `?${query}` : ""}`);
    if (!upstream.ok) {
      const messages: Record<number, string> = {
        401: "O emissor recusou a chave de API. Revise a credencial privada no servidor.",
        403: "A chave não permite esta consulta. Confira o escopo da empresa e o ambiente no emissor.",
        409: "O cadastro fiscal ainda não permite consultar o histórico. Conclua a configuração no emissor.",
        429: "O emissor limitou as consultas. Aguarde antes de atualizar novamente.",
      };
      res.status(upstream.status === 429 ? 429 : 502).json({ error: messages[upstream.status] || "Não foi possível consultar o Notas Dev. Confira a conexão e o cadastro no emissor." }); return;
    }
    res.json(await upstream.json());
  } catch (error) {
    const missing = error instanceof Error && error.message === "NOTAS_DEV_NOT_CONFIGURED";
    res.status(503).json({ error: missing ? "A integração fiscal ainda não foi configurada no servidor." : "Notas Dev temporariamente indisponível." });
  }
});

fiscalRouter.get("/notas/zip", async (req, res) => {
  const { ids } = req.query;
  if (typeof ids !== "string" || !/^\d{1,16}(?:,\d{1,16}){0,19}$/.test(ids)) {
    res.status(400).json({ error: "Selecione os documentos de uma página do histórico." }); return;
  }
  try {
    const query = new URLSearchParams({ ids: [...new Set(ids.split(","))].join(","), formato: "ambos" });
    const upstream = await consultarNotasDev(`/notas/zip?${query}`);
    if (!upstream.ok || !upstream.body) {
      const message = upstream.status === 404 ? "Nenhum documento autorizado está disponível nessa seleção."
        : upstream.status === 429 ? "O emissor limitou os downloads. Aguarde e tente novamente."
        : "O emissor não conseguiu preparar o ZIP. Tente baixar os documentos individualmente.";
      res.status(upstream.status === 429 ? 429 : upstream.status === 404 ? 404 : 502).json({ error: message }); return;
    }
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", 'attachment; filename="nfse-vagafogo.zip"');
    await pipeline(Readable.fromWeb(upstream.body as import("node:stream/web").ReadableStream), res);
  } catch {
    if (!res.headersSent && !res.destroyed) res.status(503).json({ error: "O download em lote está temporariamente indisponível." });
  }
});

fiscalRouter.get("/notas/:id/:formato", async (req, res) => {
  const { id, formato } = req.params;
  if (!/^\d{1,16}$/.test(id) || !["xml", "danfse"].includes(formato)) { res.sendStatus(400); return; }
  try {
    const upstream = await consultarNotasDev(`/notas/${id}/${formato}`);
    if (!upstream.ok) { res.status(502).json({ error: "Documento indisponível no emissor." }); return; }
    res.setHeader("Content-Type", formato === "xml" ? "application/xml" : "application/pdf");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Disposition", `attachment; filename="nfse-${id}.${formato === "xml" ? "xml" : "pdf"}"`);
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch { res.status(503).json({ error: "Não foi possível baixar o documento." }); }
});
