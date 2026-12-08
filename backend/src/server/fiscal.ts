import { Router } from "express";
import { exigirAdminCrm } from "../middleware/crmAdminAuth";

export const fiscalRouter = Router();
fiscalRouter.use((_req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });
fiscalRouter.use(exigirAdminCrm);

export async function consultarNotasDev(path: string) {
  const key = process.env.NOTAS_DEV_API_KEY?.trim();
  const empresa = process.env.NOTAS_DEV_EMPRESA_ID?.trim();
  if (!key || !empresa) throw new Error("NOTAS_DEV_NOT_CONFIGURED");
  return fetch(`https://notas.dev/v1${path}`, {
    headers: { Authorization: `Bearer ${key}`, "X-Empresa-Id": empresa },
    signal: AbortSignal.timeout(15000), redirect: "error",
  });
}

fiscalRouter.get("/status", async (_req, res) => {
  const configurado = Boolean(process.env.NOTAS_DEV_API_KEY?.trim() && process.env.NOTAS_DEV_EMPRESA_ID?.trim());
  res.json({ configurado, ambiente: process.env.NOTAS_DEV_API_KEY?.startsWith("nmcp_test_") ? "teste" : "producao" });
});

fiscalRouter.get("/:recurso", async (req, res) => {
  const recurso = req.params.recurso;
  if (!["notas", "saldo", "prontidao", "certificado"].includes(recurso)) { res.sendStatus(404); return; }
  const query = new URLSearchParams();
  if (recurso === "notas") {
    const { status, competencia, offset } = req.query;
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
