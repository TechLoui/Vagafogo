import express, { ErrorRequestHandler, Response } from "express";
import cors from "cors";
import { createHash } from "crypto";
import { criarCobrancaHandler } from "../services/assas";
import { exigirIdadesReservaSite } from "../services/siteBookingAges";
import "dotenv/config";
import webhookRouter, {
  iniciarProcessadorConfirmacoesReservaAgente,
  processarConfirmacaoReservaAgente,
  processarWebhookPagamento,
} from "./webhook";
import apiRouter from "./api";
import { fiscalRouter } from "./fiscal";
import { iniciarFilaFiscal } from "../services/fiscalWorkflow";
import { iniciarFiscalReservas } from "../services/fiscalReservas";
import { iniciarFilaPdv } from "../services/fiscalPdv";
import affiliatesRouter, { exigirGestaoLogoAgencia } from "./affiliates";
import { initializeBackendFirebaseAuth } from "../services/firebase";
import {
  consultarOcupacaoPublica, consultarReservasPublicasTitular, cpfConsultaValido,
  normalizarCpfConsulta, publicBookingDateValid,
} from "../services/publicBookingData";
import { obterContextoAfiliadoSessao, vincularContextoAfiliadoSessao } from "../services/affiliatesReferral";
import {
  iniciarLimpezaAutomaticaReservas,
  obterCamposRetencaoReservaNaAtualizacao,
} from "../services/reservaRetention";
import {
  excluirEmailDaFila,
  excluirEmailsEmMassa,
  enviarEmailManual,
  listarFilaEmailsConfirmacao,
  processarEmailsConfirmacaoPendentes,
  tentarReenviarEmailConfirmacaoReserva,
} from "../services/emailReservas";
import { prepararBoasVindasWhatsapp } from "../services/whatsapp";
import { enviarMensagemTransacionalPeloAgente } from "../services/agentTransactionalWhatsapp";
import { enfileirarAlertaAtendimentoHumano, iniciarProcessadorAlertasAtendimentoHumano } from "../services/whatsappHumanHandoffAlerts";
import { solicitarRemarcacaoReserva, decidirRemarcacaoReserva, obterContextoRemarcacao, iniciarProcessadorRemarcacoes } from "../services/reservationRescheduling";
import { criarTesteRemarcacaoUira, consultarTesteRemarcacaoUira } from "../services/reservationRescheduleTest";
import { consultarDisparosSite, listarResumosDisparosSite, registrarDisparoConfirmadoSite,
  iniciarProcessadorDisparosSite } from "../services/siteWhatsappDispatchHistory";
import {
  atualizarCampanhaWhatsapp,
  cancelarCampanhaWhatsapp,
  criarCampanhaWhatsapp,
  armazenarMidiaCampanhaWhatsapp,
  enviarTesteInternoCampanhaWhatsapp,
  iniciarCampanhaWhatsapp,
  iniciarProcessadorCampanhasWhatsapp,
  obterCapacidadeCampanhasWhatsapp,
  obterAtribuicaoCampanhaPorTelefone,
  pausarCampanhaWhatsapp,
  processarFilaCampanhasWhatsapp,
  registrarAckCampanhaExterno,
  registrarCliqueCampanha,
  registrarRespostaCampanhaExterna,
  reenfileirarErrosCampanhaWhatsapp,
  removerMidiaCampanhaWhatsapp,
  retomarCampanhaWhatsapp,
} from "../services/whatsappCampaigns";
import {
  iniciarProcessadorAvisosNovaReserva,
  processarAvisosNovaReservaEquipe,
  reenfileirarAvisoNovaReservaEquipe,
} from "../services/whatsappReservationAlerts";
import {
  iniciarProcessadorConfirmacoesReservaWhatsapp,
  processarConfirmacaoReservaWhatsapp,
} from "../services/whatsappReservationConfirmations";
import { iniciarProcessadorLembretesWhatsappDoDia } from "../services/whatsappDailyReminders";
import { iniciarProcessadorAgradecimentosPendentes } from "../services/whatsappArrivalThanks";
import { classificarDataDisparo, normalizarDataDisparo } from "../services/whatsappDispatchDate";
import {
  iniciarLimpezaFilasWhatsappVencidas,
  limparFilasWhatsappVencidas,
} from "../services/whatsappDispatchQueueCleanup";
import { garantirConfiguracaoAutomacoesWhatsapp } from "../services/whatsappAutomationConfig";
import { exigirAdminCrm, obterIdentidadeAdminCrm } from "../middleware/crmAdminAuth";
import { limitarEventosJornada } from "../middleware/crmJourneyRateLimit";
import { registrarEventoJornada } from "../services/crmJourneys";
import { agentServiceConfigured, requestAgentService, type AgentResponse } from "../services/agentGateway";
import {
  alterarModoConversaSite,
  atualizarProgressoReservaSite,
  suspenderRetomadaComercialSite,
  isSiteConversationJid,
  listarConversasSite,
  limparConversasSiteExpiradas,
  listarMensagensConversaSite,
  marcarConversaSiteLida,
  obterConversaSite,
  registrarMensagemConversaSite,
  recuperarBotAposOfertaHumanaSite,
  recuperarBotParaRemarcacaoSite,
  removerConversaSite,
  siteSessionIdFromJid,
  type SiteConversationMode,
} from "../services/siteChatConversations";
import { estadoRetomadaSite, iniciarProcessadorLembretesReservaSite } from "../services/siteBookingFollowups";
import { obterFirestoreAdmin } from "../services/firebaseAdmin";
import { consultaCpfNoChatSite, isSiteNamePrompt, isSitePhonePrompt, nameFromSiteMessage, normalizeSiteVisitorName, siteVisitorIdentityDecision } from "../services/siteChatIdentity";
import { shouldOfferEnvironmentalEducationContact } from "../services/siteEnvironmentalEducation";
import { consultarAgendaReservaSite } from "../services/siteBookingAvailability";
import { requireTimeBeforeParticipants } from "../services/siteBookingStepOrder";
import { deveEfetivarHandoffSite, intencaoRemarcacaoLegadaSite, alvoRemarcacaoLegadaSite } from "../services/siteHumanHandoffPolicy";
import { podeEscalonarLigacaoSite, podeResponderContinuacaoAutomaticaSite } from "../services/siteOwnerEscalation";
import {
  escolhaModoReservaSite,
  carregarContextoModoReservaSite,
  corrigirRepeticaoModoReservaSite,
  selecionarModoReservaSite,
} from "../services/siteBookingMode";
import {
  dadosContinuacaoWhatsapp,
  mensagemContinuacaoWhatsappLegada,
  processarContinuacaoWhatsappSite,
  recusouContinuacaoWhatsapp,
  solicitouContinuacaoWhatsapp,
  solicitouNovaTentativaWhatsapp,
  telefoneContinuacaoWhatsapp,
} from "../services/siteWhatsAppContinuation";
import { exigirServicoAgente } from "../middleware/agentInternalAuth";
import {
  armazenarFotoGaleriaAgente,
  definirFotoPadraoGaleriaAgente,
  excluirFotoGaleriaAgente,
  listarGaleriaAgente,
  obterFotosGaleriaParaAgente,
} from "../services/agentMediaGallery";
import {
  atualizarPreferenciasPosReservaAgente,
  atualizarLeadAgente,
  consultarReservaClienteAgente,
  criarLinkCartaoAgente,
  criarLinkPixExistenteAgente,
  diagnosticarIntegridadeAgente,
  excluirLeadAgente,
  excluirRascunhoReservaAgente,
  excluirTodosLeadsAgente,
  finalizarLeadAgentePorEncerramento,
  finalizarLeadAgentePorDuvidaResolvida,
  iniciarFinalizadorLeadsAgente,
  listarCatalogoAgente,
  obterCheckoutAgente,
  obterCheckoutAgentePublico,
  obterRascunhoReservaAgente,
  registrarInatividadeLeadAgente,
  registrarLeadAgente,
  retornarLeadAgenteAoBot,
  reservaAgenteTemConfirmacaoResumo,
  salvarRascunhoReservaAgente,
  simularReservaAgente,
  sincronizarPixReservaCorrigida,
  validarParticipacaoSite,
} from "../services/agentReservationTools";
import { corrigirPixReservaAgente, concluirSincronizacaoPixCorrigido } from "../services/agentPixCorrection";
import {
  alterarDisponibilidadeOperadorAgente,
  atualizarOperadorInternoAgente,
  consultarDisponibilidadeOperadorAgente,
  consultarReservasOperadorAgente,
  excluirOperadorInternoAgente,
  listarAuditoriaOperadoresAgente,
  listarOperadoresInternosAgente,
  obterContextoOperadorInternoAgente,
  salvarOperadorInternoAgente,
} from "../services/agentInternalOperators";

const app = express();

// Railway encaminha o IP original por um unico proxy. Necessario para que o
// rate limit das submissoes publicas nao trate todos os visitantes como um so.
app.set("trust proxy", 1);

// Permitir requisições do localhost:5173 (seu front-end)
app.use(cors());

const decodeHeader = (value: string | undefined) => {
  try { return decodeURIComponent(value ?? ""); } catch { return value ?? ""; }
};

app.post('/crm/agente/galeria', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }), exigirAdminCrm, async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ error: 'AGENT_GALLERY_MEDIA_BODY_INVALID' });
      return;
    }
    const foto = await armazenarFotoGaleriaAgente(
      req.body,
      req.get('Content-Type'),
      decodeHeader(req.get('X-File-Name')),
      decodeHeader(req.get('X-Gallery-Category')),
      decodeHeader(req.get('X-Gallery-Title')),
      decodeHeader(req.get('X-Gallery-Caption')),
      obterIdentidadeAdminCrm(res),
    );
    res.status(201).json({ foto });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/crm/campanhas/midia', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp'], limit: '5mb' }), exigirAdminCrm, async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      res.status(400).json({ success: false, error: 'CAMPAIGN_MEDIA_BODY_INVALID' });
      return;
    }
    const midia = await armazenarMidiaCampanhaWhatsapp(
      req.body,
      req.get('Content-Type'),
      decodeURIComponent(req.get('X-File-Name') ?? 'campanha'),
      obterIdentidadeAdminCrm(res),
    );
    res.status(201).json({ success: true, midia });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});

// A 2 MB agency logo is transported as base64. Authenticate before accepting
// its larger JSON body; other API requests keep the existing 1 MB limit.
const parseAgencyLogo = express.json({ limit: '3mb' });
app.post('/api/affiliates/agencies/:id/logo', exigirGestaoLogoAgencia, (req: express.Request, res: Response, next: express.NextFunction) => {
  parseAgencyLogo(req, res, (error?: unknown) => {
    if (error) {
      const tooLarge = (error as { type?: string }).type === 'entity.too.large';
      res.status(tooLarge ? 413 : 400).json({ code: tooLarge ? 'AFFILIATE_LOGO_TOO_LARGE' : 'AFFILIATE_LOGO_INVALID',
        error: tooLarge ? 'Use uma imagem de até 2 MB.' : 'Não foi possível ler a imagem enviada.' });
      return;
    }
    next();
  });
});

// Formularios extensos podem ultrapassar o default de 100 KB do body-parser.
// A validacao de dominio ainda limita o documento normalizado antes do Firestore.
app.use(express.json({ limit: "1mb" }));

// Health check
app.get('/health', (req, res) => {
  res.status(200).json({
    status: 'ok',
    build: '2026-10-19.5-site-optional-identity',
    revision: process.env.RAILWAY_GIT_COMMIT_SHA?.slice(0, 12) || null,
    siteChatPersistence: obterFirestoreAdmin() ? 'configured' : 'unavailable',
    timestamp: new Date().toISOString(),
  });
});

type SiteChatWindow = { startedAt: number; count: number };
const siteChatWindows = new Map<string, SiteChatWindow>();
let siteChatRateChecks = 0;
const SITE_CHAT_WINDOW_MS = 10 * 60 * 1000;
const SITE_CHAT_MAX_MESSAGES = 30;
const SITE_CHAT_INACTIVITY_MS = 2 * 60 * 60 * 1000;

const normalizeSiteChatPhone = (value: unknown) => {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (!digits) return "";
  return digits.length === 10 || digits.length === 11 ? `55${digits}` : digits;
};

const consumeSiteChatRateLimit = (key: string, windowMs = SITE_CHAT_WINDOW_MS, maximum = SITE_CHAT_MAX_MESSAGES) => {
  const now = Date.now();
  siteChatRateChecks += 1;
  if (siteChatRateChecks % 500 === 0) {
    for (const [storedKey, value] of siteChatWindows) {
      if (now - value.startedAt > 60 * 60 * 1000) siteChatWindows.delete(storedKey);
    }
  }
  const current = siteChatWindows.get(key);
  if (!current || now - current.startedAt >= windowMs) {
    siteChatWindows.set(key, { startedAt: now, count: 1 });
    return true;
  }
  if (current.count >= maximum) return false;
  current.count += 1;
  return true;
};

app.use('/api/affiliates', affiliatesRouter);

app.get('/api/public/occupancy', async (req, res) => {
  const date = String(req.query.date ?? '');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  const maximum = new Date(`${today}T12:00:00Z`);
  maximum.setUTCFullYear(maximum.getUTCFullYear() + 2);
  if (!publicBookingDateValid(date) || date < today || date > maximum.toISOString().slice(0, 10)) {
    res.status(400).json({ error: 'Informe uma data de visita válida.' });
    return;
  }
  if (!consumeSiteChatRateLimit(`public-occupancy:${req.ip}`, 60 * 60 * 1000, 240)) {
    res.status(429).json({ error: 'Aguarde um momento antes de consultar novamente.' });
    return;
  }
  try {
    res.set('Cache-Control', 'public, max-age=15');
    res.json({ date, ocupacao: await consultarOcupacaoPublica(date) });
  } catch {
    res.status(503).json({ error: 'Não foi possível conferir as vagas agora.' });
  }
});

app.post('/api/public/reservations/lookup', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const cpf = normalizarCpfConsulta(req.body?.cpf);
  if (!cpfConsultaValido(cpf)) {
    res.status(400).json({ error: 'Informe um CPF válido do titular da reserva.' });
    return;
  }
  if (!consumeSiteChatRateLimit(`public-reservation-lookup:${req.ip}`, 10 * 60 * 1000, 12)) {
    res.status(429).json({ error: 'Aguarde alguns minutos antes de tentar novamente.' });
    return;
  }
  try {
    res.json({ reservas: await consultarReservasPublicasTitular(cpf) });
  } catch {
    res.status(503).json({ error: 'Não foi possível consultar a reserva agora.' });
  }
});

// Canal publico do chat do site. O navegador nunca recebe o token interno do
// Agente: o backend valida e limita a entrada antes de encaminhar ao mesmo
// cerebro usado pelo atendimento assistido e pelo CRM.
app.get('/atendimento/site/catalogo', async (_req, res) => {
  try {
    const catalogo = await listarCatalogoAgente(true);
    res.set('Cache-Control', 'public, max-age=60');
    res.json({
      tiposClientes: catalogo.tiposClientes.map(({ id, nome, descricao, perguntarIdade, idadeMinima, idadeMaxima }) =>
        ({ id, nome, descricao, perguntarIdade, idadeMinima, idadeMaxima })),
      pacotes: catalogo.pacotes.map(({ id, nome, descricao, iconeUrl, emoji, modoHorario, horarios, horarioInicio, horarioFim, aviso, diasSemana, datasBloqueadas, aceitaPet, precosPorTipo }) =>
        ({ id, nome, descricao, iconeUrl, emoji, modoHorario, horarios, horarioInicio, horarioFim, aviso, diasSemana, datasBloqueadas, aceitaPet, precosPorTipo })),
      combos: catalogo.combos.map(({ id, nome, descricao, iconeUrl, emoji, pacoteIds, precosPorTipo, preco, desconto }) =>
        ({ id, nome, descricao, iconeUrl, emoji, pacoteIds, precosPorTipo, preco, desconto })),
    });
  } catch {
    res.status(503).json({ error: 'SITE_CHAT_CATALOG_UNAVAILABLE' });
  }
});

app.get('/atendimento/site/agenda', async (req, res) => {
  const month = String(req.query.mes ?? "").trim();
  const rawIds = String(req.query.pacotes ?? "").trim();
  const packageIds = rawIds.split(",").filter(Boolean);
  const currentMonth = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).format(new Date());
  const maximumMonth = new Date(`${currentMonth}-01T12:00:00Z`);
  maximumMonth.setUTCMonth(maximumMonth.getUTCMonth() + 24);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month < currentMonth || month > maximumMonth.toISOString().slice(0, 7)
    || packageIds.length < 1 || packageIds.length > 3 || packageIds.some((id) => !/^[A-Za-z0-9_-]{1,100}$/.test(id))
    || new Set(packageIds).size !== packageIds.length) {
    res.status(400).json({ error: 'SITE_BOOKING_AGENDA_INPUT_INVALID' });
    return;
  }
  if (!consumeSiteChatRateLimit(`agenda:${req.ip ?? "unknown"}`, 60 * 60 * 1000, 120)) {
    res.status(429).json({ error: 'SITE_BOOKING_AGENDA_RATE_LIMIT' });
    return;
  }
  try {
    const agenda = await consultarAgendaReservaSite(month, packageIds);
    res.set('Cache-Control', 'private, max-age=15');
    res.json({ mes: month, ...agenda });
  } catch {
    res.status(503).json({ error: 'SITE_BOOKING_AGENDA_UNAVAILABLE' });
  }
});

app.post('/atendimento/site/mensagem', async (req, res) => {
  try {
  const mensagem = String(req.body?.mensagem ?? "").trim().slice(0, 4096);
  const nomeRecebido = normalizeSiteVisitorName(req.body?.nome);
  const telefone = normalizeSiteChatPhone(req.body?.telefone);
  const sessionId = String(req.body?.sessionId ?? "").trim().slice(0, 120);
  const messageId = String(req.body?.messageId ?? "").trim().replace(/[^A-Za-z0-9_-]/g, "").slice(0, 160);
  if (!mensagem || !/^site_[A-Za-z0-9_-]{12,110}$/.test(sessionId) || (telefone && !/^55[1-9]\d{9,10}$/.test(telefone))) {
    res.status(400).json({ error: "SITE_CHAT_REQUEST_INVALID" });
    return;
  }

  const historySource = Array.isArray(req.body?.historico) ? req.body.historico : [];
  const historico = historySource
    .filter((item: any) => item && (item.role === "user" || item.role === "assistant"))
    .map((item: any) => ({
      role: item.role,
      content: String(item.content ?? "").trim().slice(0, 4096),
    }))
    .filter((item: { content: string }) => item.content)
    .slice(-50);
  const clientIp = req.ip ?? "unknown";
  const withinSessionLimit = consumeSiteChatRateLimit(`session:${clientIp}:${sessionId}`);
  const withinIpLimit = consumeSiteChatRateLimit(`ip:${clientIp}`, 60 * 60 * 1000, 120);
  if (!withinSessionLimit || !withinIpLimit) {
    res.status(429).json({ error: "SITE_CHAT_RATE_LIMIT", mensagem: "Aguarde alguns minutos antes de enviar outra mensagem." });
    return;
  }

  let existingConversation = await obterConversaSite(sessionId);
  if (existingConversation?.phone && telefone && existingConversation.phone !== telefone) {
    res.status(403).json({ error: "SITE_CHAT_SESSION_PHONE_MISMATCH" });
    return;
  }
  if (existingConversation && Date.now() - existingConversation.lastMessageAt >= SITE_CHAT_INACTIVITY_MS) {
    res.status(410).json({ error: "SITE_CHAT_SESSION_EXPIRED", mensagem: "Este atendimento expirou após 2 horas sem atividade. Inicie um novo chat para continuar." });
    return;
  }
  if (req.body?.affiliateContextToken !== undefined) {
    if (process.env.AFFILIATES_ENABLED !== 'true') {
      res.status(503).json({ code: 'AFFILIATES_NOT_ENABLED', mensagem: 'Este link de indicação ainda não está disponível.' });
      return;
    }
    try {
      await vincularContextoAfiliadoSessao(req.body.affiliateContextToken, sessionId);
    } catch {
      res.status(409).json({ code: 'AFFILIATE_REFERRAL_INVALID', mensagem: 'Não foi possível vincular esta indicação ao atendimento. Confira seu link ou inicie uma nova reserva.' });
      return;
    }
  }
  if (existingConversation?.mode === "blocked") {
    res.status(403).json({
      error: "SITE_CHAT_SESSION_BLOCKED",
      mensagem: "Este atendimento está indisponível no momento.",
    });
    return;
  }
  if (existingConversation?.mode === "human" && existingConversation.updatedBy === "jatoba") {
    const legacyReschedule = intencaoRemarcacaoLegadaSite(existingConversation, mensagem);
    if (legacyReschedule) {
      // Restore the real intake before reactivating the bot, so a CPF/date in
      // this turn cannot be mistaken for a new sale or a WhatsApp number.
      await solicitarRemarcacaoReserva({ sessionId, canal: "site", telefone: telefone || existingConversation.phone,
        nomeContato: existingConversation.name, mensagemCliente: legacyReschedule, ...alvoRemarcacaoLegadaSite(legacyReschedule) });
      const restored = await recuperarBotParaRemarcacaoSite(sessionId, mensagem);
      if (restored) existingConversation = restored.conversation;
    }
    const recovered = await recuperarBotAposOfertaHumanaSite(sessionId);
    if (recovered) existingConversation = recovered.conversation;
    if (existingConversation?.mode === "blocked") {
      res.status(403).json({ error: "SITE_CHAT_SESSION_BLOCKED", mensagem: "Este atendimento está indisponível no momento." });
      return;
    }
  }

  const lastSiteMessage = existingConversation?.messages[existingConversation.messages.length - 1];
  const reschedulingContext = await obterContextoRemarcacao({ sessionId, telefone: telefone || existingConversation?.phone || "" })
    .catch(() => ({ pendente: false, contexto: undefined }));
  const consultaCpf = consultaCpfNoChatSite(mensagem, existingConversation?.messages ?? []);
  const collectingReservationIdentity = consultaCpf || reschedulingContext.pendente
    && ["cpf", "reserva", "horarioAtual"].includes(String(reschedulingContext.contexto?.proximoCampo || ""));
  const awaitingName = lastSiteMessage?.from === "bot" && isSiteNamePrompt(lastSiteMessage.text);
  // registrarMensagemConversaSite mutates the cached conversation in place. Capture
  // the identity that existed before this client message for the next decision.
  const previousName = existingConversation?.name ?? "";
  const previousPhone = existingConversation?.phone ?? "";
  const previousLastFrom = existingConversation?.lastFrom ?? "";
  const priorPhonePrompt = [...(existingConversation?.messages ?? [])].reverse().find((item) => item.from === "bot")?.text ?? "";
  const nome = nameFromSiteMessage(mensagem, awaitingName) || nomeRecebido || existingConversation?.name || "";
  const wantsWhatsapp = solicitouContinuacaoWhatsapp(mensagem);
  const ownerEscalation = podeEscalonarLigacaoSite(mensagem, existingConversation);
  const awaitingWhatsappPhone = existingConversation?.whatsappContinuation?.status === "awaiting_phone";
  const collectingOwnerPhone = awaitingWhatsappPhone && existingConversation?.whatsappContinuation?.reason === "ligacao_nao_atendida";
  const suppliedOwnerPhone = Boolean(telefone || (telefoneContinuacaoWhatsapp(mensagem)
    && (/^[\d\s()+.\-]+$/.test(mensagem) || /\bmeu (?:whatsapp|telefone|numero|número)\b/i.test(mensagem))));
  const collectingWhatsapp = awaitingWhatsappPhone && !reschedulingContext.pendente;
  const retryingWhatsapp = existingConversation?.whatsappContinuation?.status === "failed"
    && solicitouNovaTentativaWhatsapp(mensagem);
  const telefoneInformado = telefone || (
    !collectingReservationIdentity && !existingConversation?.phone && (nome || wantsWhatsapp || collectingWhatsapp)
      && (!ownerEscalation || /\bmeu (?:whatsapp|telefone|numero|número)\b/i.test(mensagem))
      && (!collectingOwnerPhone || suppliedOwnerPhone)
      ? telefoneContinuacaoWhatsapp(mensagem) : ""
  );
  const telefoneAtendimento = telefoneInformado.length >= 12 && telefoneInformado.length <= 13
    ? telefoneInformado
    : existingConversation?.phone || "";

  const clientSourceId = `client:${messageId || createHash("sha256").update(`${sessionId}\0${mensagem}`).digest("hex")}`;
  const storedClientMessage = await registrarMensagemConversaSite(sessionId, {
    from: "client",
    text: mensagem,
    sourceId: clientSourceId,
    name: nome,
    phone: telefoneAtendimento,
    incrementUnread: true,
  });
  if (!consultaCpf && (!existingConversation || (nome && previousName !== nome) || (!previousPhone && telefoneAtendimento))) {
    try {
      await registrarLeadAgente({
        sessionId,
        telefone: telefoneAtendimento,
        canal: "site",
        nome,
        etapa: "contato_iniciado",
        resultado: "em_andamento",
        resumo: "Atendimento iniciado no chat do site; interesse em acompanhamento.",
        proximaAcao: "Acompanhar atendimento no chat do site",
      });
    } catch (error) {
      console.error("[site-chat] Nao foi possivel registrar o lead do site:", error);
    }
  }
  if (!consultaCpf && (wantsWhatsapp || collectingWhatsapp || retryingWhatsapp || ownerEscalation)
    && podeResponderContinuacaoAutomaticaSite(storedClientMessage.conversation)) {
    const continuation = await processarContinuacaoWhatsappSite({
      sessionId,
      sourceId: clientSourceId,
      human: wantsWhatsapp || ownerEscalation,
      ownerEscalation,
      ...(ownerEscalation ? { reason: "ligacao_nao_atendida" } : {}),
      cancelled: collectingWhatsapp && recusouContinuacaoWhatsapp(mensagem),
    }).catch((error) => {
      if (error instanceof Error && error.message === "SITE_CHAT_OPERATOR_ACTIVE") return null;
      throw error;
    });
    if (!continuation) {
      res.json({
        resposta: "", session_id: sessionId, atendimento_humano: true,
        media: null, mensagens_adicionais: [], handoff: null,
        ...dadosContinuacaoWhatsapp(storedClientMessage.conversation.whatsappContinuation),
      });
      return;
    }
    await registrarMensagemConversaSite(sessionId, {
      from: "bot", text: continuation.reply,
      sourceId: `bot:${clientSourceId}:whatsapp-continuation`,
      name: storedClientMessage.conversation.name,
      phone: storedClientMessage.conversation.phone,
    });
    await atualizarProgressoReservaSite(sessionId, continuation.bookingUi, storedClientMessage.message.ts);
    res.json({
      resposta: continuation.reply,
      session_id: sessionId,
      nome_contato: storedClientMessage.conversation.name,
      telefone_contato: storedClientMessage.conversation.phone,
      atendimento_humano: continuation.human,
      media: null, mensagens_adicionais: [], handoff: null,
      booking_ui: continuation.bookingUi,
      ...dadosContinuacaoWhatsapp(continuation.continuation),
    });
    return;
  }
  if (storedClientMessage.conversation.mode === "human") {
    res.json({
      resposta: "",
      session_id: sessionId,
      atendimento_humano: true,
      media: null,
      mensagens_adicionais: [],
      handoff: null,
      ...dadosContinuacaoWhatsapp(storedClientMessage.conversation.whatsappContinuation),
    });
    return;
  }
  if (storedClientMessage.conversation.mode === "blocked") {
    res.status(403).json({ error: "SITE_CHAT_SESSION_BLOCKED", mensagem: "Este atendimento está indisponível no momento." });
    return;
  }

  const bookingModeChoice = escolhaModoReservaSite(mensagem, req.body?.respostaInterativa);
  let bookingModeSelection: Awaited<ReturnType<typeof selecionarModoReservaSite>> | null = null;
  if (bookingModeChoice) {
    bookingModeSelection = await selecionarModoReservaSite({
      sessionId, phone: storedClientMessage.conversation.phone, mode: bookingModeChoice,
      bookingUi: storedClientMessage.conversation.bookingUi,
    });
    if (bookingModeChoice === "site") {
      await registrarMensagemConversaSite(sessionId, {
        from: "bot", text: bookingModeSelection.reply,
        sourceId: `bot:${clientSourceId}:booking-mode`,
        name: storedClientMessage.conversation.name, phone: storedClientMessage.conversation.phone,
      });
      await atualizarProgressoReservaSite(sessionId, null, storedClientMessage.message.ts, bookingModeSelection.draft);
      res.json({
        resposta: bookingModeSelection.reply, session_id: sessionId,
        nome_contato: storedClientMessage.conversation.name,
        atendimento_humano: false, media: null, mensagens_adicionais: [], handoff: null, booking_ui: null,
        booking_form_url: bookingModeSelection.booking_form_url,
        booking_mode_selected: "self_service",
        booking_form_saved: bookingModeSelection.saved,
        ...dadosContinuacaoWhatsapp(storedClientMessage.conversation.whatsappContinuation),
      });
      return;
    }
  }

  const contactName = storedClientMessage.conversation.name;
  const contactPhone = storedClientMessage.conversation.phone;
  const retryingUnansweredPhone = previousLastFrom === "client"
    && isSitePhonePrompt(priorPhonePrompt)
    && normalizeSiteChatPhone(mensagem) === contactPhone;
  const identity = collectingReservationIdentity ? { reply: "", step: null, pendingRequest: "" } : siteVisitorIdentityDecision({
    name: contactName,
    phone: contactPhone,
    hadName: Boolean(previousName),
    hadPhone: Boolean(previousPhone) && !retryingUnansweredPhone,
    messages: storedClientMessage.conversation.messages,
  });
  if (identity.reply) {
    await registrarMensagemConversaSite(sessionId, {
      from: "bot",
      text: identity.reply,
      sourceId: `bot:${clientSourceId}:identity`,
      name: contactName,
      phone: contactPhone,
    });
    await atualizarProgressoReservaSite(sessionId, null, storedClientMessage.message.ts);
    res.json({
      resposta: identity.reply,
      session_id: sessionId,
      nome_contato: contactName,
      media: null,
      mensagens_adicionais: [],
      atendimento_humano: false,
      handoff: null,
      booking_ui: identity.step ? { step: identity.step } : null,
      ...dadosContinuacaoWhatsapp(storedClientMessage.conversation.whatsappContinuation),
    });
    return;
  }

  const respostaInterativa = req.body?.respostaInterativa && typeof req.body.respostaInterativa === "object"
    && !Array.isArray(req.body.respostaInterativa) ? req.body.respostaInterativa : null;
  const bookingAtual = storedClientMessage.conversation.bookingUi;
  let participacao: Awaited<ReturnType<typeof validarParticipacaoSite>> | null = null;
  if (respostaInterativa?.step === "participants" && bookingAtual?.step === "participants" && !reschedulingContext.pendente) {
    participacao = await validarParticipacaoSite(respostaInterativa);
    if (participacao.pendencias.length) {
      const resposta = participacao.pendencias.join(" ");
      await registrarMensagemConversaSite(sessionId, {
        from: "bot", text: resposta, sourceId: `bot:${clientSourceId}:participantes`, name: contactName, phone: contactPhone,
      });
      await atualizarProgressoReservaSite(sessionId, bookingAtual, storedClientMessage.message.ts);
      res.json({
        resposta, session_id: sessionId, nome_contato: contactName, atendimento_humano: false,
        media: null, mensagens_adicionais: [], handoff: null, booking_ui: bookingAtual,
        ...dadosContinuacaoWhatsapp(storedClientMessage.conversation.whatsappContinuation),
      });
      return;
    }
    await salvarRascunhoReservaAgente({
      sessionId, telefone: contactPhone,
      participantesPorTipo: participacao.participantesPorTipo,
      idadesPorTipo: participacao.idadesPorTipo,
    });
  }

  const response = await requestAgentService("ai", "/ask", {
    method: "POST",
    body: {
      pergunta: consultaCpf ? `Quero consultar os detalhes da minha reserva. ${mensagem}` : identity.pendingRequest || mensagem,
      session_id: sessionId,
      mode: "site",
      remarcacao_pendente: reschedulingContext.pendente === true,
      remarcacao_contexto: reschedulingContext.contexto,
      telefone: contactPhone,
      nome_contato: contactName,
      historico,
      resposta_interativa: bookingModeSelection?.selection || (participacao ? {
        step: "participants",
        participantesPorTipo: participacao.participantesPorTipo,
        idadesPorTipo: participacao.idadesPorTipo,
      } : respostaInterativa),
    },
    timeoutMs: 100_000,
  });
  if (response.status < 200 || response.status >= 300 || !response.body || typeof response.body !== "object") {
    res.status(response.status >= 400 && response.status < 600 ? response.status : 502).json({
      error: "SITE_CHAT_AGENT_UNAVAILABLE",
    });
    return;
  }

  const body = response.body as Record<string, any>;
  if (participacao && body.booking_ui && typeof body.booking_ui === "object" && !Array.isArray(body.booking_ui)) {
    body.booking_ui.draft = {
      ...bookingAtual?.draft as Record<string, unknown>,
      ...body.booking_ui.draft,
      participantesPorTipo: participacao.participantesPorTipo,
      idadesPorTipo: participacao.idadesPorTipo,
    };
  }
  if (!reschedulingContext.pendente && !body.handoff) {
    const correctedAges = await exigirIdadesReservaSite(body.booking_ui, bookingAtual?.draft);
    if (correctedAges) {
      body.booking_ui = correctedAges.ui;
      body.resposta = correctedAges.resposta;
      body.mensagens_adicionais = [];
    }
  }
  if (body.handoff && typeof body.handoff === "object" && !deveEfetivarHandoffSite({
    message: identity.pendingRequest || mensagem,
    reply: String(body.resposta || ""),
    messages: storedClientMessage.conversation.messages,
  })) {
    body.handoff = null;
  }
  if (body.booking_ui?.step === "booking_mode" && !body.handoff) {
    const draftObject = (value: unknown) => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const chosen = await carregarContextoModoReservaSite({
      sessionId, phone: contactPhone,
      mode: bookingModeSelection?.mode || storedClientMessage.conversation.bookingMode,
      draft: {
        ...draftObject(storedClientMessage.conversation.bookingUi?.draft),
        ...draftObject(bookingModeSelection?.draft),
        ...draftObject(body.booking_ui.draft),
      },
    });
    corrigirRepeticaoModoReservaSite(body, chosen.mode, chosen.draft, storedClientMessage.conversation.bookingFormUrl);
  }
  if (body.booking_ui && typeof body.booking_ui === "object"
    && ["participants", "availability"].includes(body.booking_ui.step) && body.booking_ui.draft?.ofertaId) {
    try {
      const catalog = await listarCatalogoAgente();
      const checkingAvailability = body.booking_ui.step === "availability";
      const corrected = requireTimeBeforeParticipants(checkingAvailability ? { ...body.booking_ui, step: "participants" } : body.booking_ui, catalog.pacotes, catalog.combos);
      if (corrected) {
        body.booking_ui = corrected;
        body.resposta = checkingAvailability
          ? "Já tenho os participantes informados. Antes de conferir as vagas, escolha o horário do brunch. 🌿"
          : "Perfeito! Antes de informar quantas pessoas vão participar, escolha o horário do brunch. Depois seguimos com os participantes e o resumo da visita. 🌿";
        body.mensagens_adicionais = [];
      }
    } catch (error) {
      console.error("[site-chat] Não foi possível conferir a ordem da reserva:", error);
    }
  }
  const currentConversation = await obterConversaSite(sessionId);
  if (currentConversation?.mode === "blocked") {
    res.status(403).json({ error: "SITE_CHAT_SESSION_BLOCKED", mensagem: "Este atendimento está indisponível no momento." });
    return;
  }
  if (currentConversation?.mode === "human") {
    res.json({
      resposta: "",
      session_id: sessionId,
      atendimento_humano: true,
      media: null,
      mensagens_adicionais: [],
      handoff: null,
      ...dadosContinuacaoWhatsapp(currentConversation.whatsappContinuation),
    });
    return;
  }
  let resposta = String(body.resposta ?? "").slice(0, 12_000);
  let mensagensAdicionais = Array.isArray(body.mensagens_adicionais)
    ? body.mensagens_adicionais.map((item: unknown) => String(item ?? "").slice(0, 4096)).filter(Boolean).slice(0, 3)
    : [];
  let continuation: Awaited<ReturnType<typeof processarContinuacaoWhatsappSite>> | null = null;
  if (body.handoff && typeof body.handoff === "object") {
    continuation = await processarContinuacaoWhatsappSite({
      sessionId, sourceId: clientSourceId, human: true,
      reason: String(body.handoff.motivo ?? "excecao_operacional"),
      handoffText: resposta,
    });
    resposta = continuation.reply;
    mensagensAdicionais = [];
    body.booking_ui = continuation.bookingUi;
  }
  if (resposta) {
    await registrarMensagemConversaSite(sessionId, {
      from: "bot",
      text: resposta,
      sourceId: `bot:${clientSourceId}:main`,
      name: contactName,
      phone: contactPhone,
      mediaType: body.media?.type,
    });
  }
  for (let index = 0; index < mensagensAdicionais.length; index += 1) {
    await registrarMensagemConversaSite(sessionId, {
      from: "bot",
      text: mensagensAdicionais[index],
      sourceId: `bot:${clientSourceId}:extra:${index}`,
      name: contactName,
      phone: contactPhone,
    });
  }
  await atualizarProgressoReservaSite(sessionId, body.booking_ui, storedClientMessage.message.ts);
  if (body.remarcacao && typeof body.remarcacao === "object") await suspenderRetomadaComercialSite(sessionId);

  res.json({
    resposta,
    session_id: String(body.session_id ?? sessionId).slice(0, 120),
    nome_contato: contactName,
    media: body.media && typeof body.media === "object" ? body.media : null,
    mensagens_adicionais: mensagensAdicionais,
    atendimento_humano: continuation ? continuation.human : Boolean(body.handoff),
    handoff: body.handoff && typeof body.handoff === "object" && continuation?.continuation.status !== "awaiting_phone" ? body.handoff : null,
    booking_ui: body.booking_ui && typeof body.booking_ui === "object" ? body.booking_ui : null,
    environmental_education_card: shouldOfferEnvironmentalEducationContact(identity.pendingRequest || mensagem),
    ...(typeof body.booking_form_url === "string" ? { booking_form_url: body.booking_form_url } : {}),
    ...dadosContinuacaoWhatsapp(continuation?.continuation || currentConversation?.whatsappContinuation),
  });
  } catch (error) {
    console.error("[site-chat] Falha ao responder mensagem:", error);
    if (!res.headersSent) {
      res.status(503).json({
        error: "SITE_CHAT_TEMPORARILY_UNAVAILABLE",
        mensagem: "O atendimento oscilou por um instante. Tente enviar novamente.",
      });
    }
  }
});

app.get('/atendimento/site/sessao/:sessionId/mensagens', async (req, res) => {
  const sessionId = String(req.params.sessionId ?? "").trim().slice(0, 120);
  const telefone = normalizeSiteChatPhone(req.query.telefone);
  const after = Number.isFinite(Number(req.query.after)) ? Math.max(0, Number(req.query.after)) : 0;
  if (!/^site_[A-Za-z0-9_-]{12,110}$/.test(sessionId) || (telefone && (telefone.length < 12 || telefone.length > 13))) {
    res.status(400).json({ error: "SITE_CHAT_REQUEST_INVALID" });
    return;
  }
  const conversation = await obterConversaSite(sessionId);
  if (!conversation || conversation.phone !== telefone) {
    res.status(404).json({ error: "SITE_CHAT_SESSION_NOT_FOUND" });
    return;
  }
  if (Date.now() - conversation.lastMessageAt >= SITE_CHAT_INACTIVITY_MS) {
    res.status(410).json({ error: "SITE_CHAT_SESSION_EXPIRED" });
    return;
  }
  res.set("Cache-Control", "no-store");
  const resuming = req.query.retomar === "1";
  res.json({
    session_id: sessionId,
    mode: conversation.whatsappContinuation?.status === "awaiting_phone" && podeResponderContinuacaoAutomaticaSite(conversation) ? "bot" : conversation.mode,
    ...dadosContinuacaoWhatsapp(conversation.whatsappContinuation),
    ...(resuming ? { name: conversation.name, phone: conversation.phone, booking_ui: conversation.bookingUi,
      booking_mode: conversation.bookingMode, booking_form_url: conversation.bookingFormUrl } : {}),
    messages: await listarMensagensConversaSite(sessionId, after, !resuming),
  });
});

app.get('/r/:campanhaId/:destinatarioId', async (req, res) => {
  const base = (process.env.PUBLIC_SITE_BASE_URL ?? "https://vagafogo.com.br").trim().replace(/\/+$/, "");
  const campaignId = String(req.params.campanhaId ?? "").slice(0, 100);
  const recipientId = String(req.params.destinatarioId ?? "").slice(0, 100);
  await registrarCliqueCampanha(campaignId, recipientId).catch((error) => {
    console.error("[crm][campanha] Falha ao registrar clique:", error);
  });
  const query = new URLSearchParams({
    cid: campaignId,
    rid: recipientId,
    source_channel: "whatsapp",
    utm_source: "whatsapp",
    utm_medium: "campaign",
    utm_campaign: campaignId,
  });
  res.set("Cache-Control", "no-store");
  res.redirect(302, `${base}/reservar?${query.toString()}`);
});

app.get('/checkout-agente/:token', async (req, res) => {
  res.set("Cache-Control", "no-store, max-age=0");
  res.set("Pragma", "no-cache");
  try {
    res.json(await obterCheckoutAgentePublico(req.params.token));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message === "AGENT_CHECKOUT_NOT_FOUND" ? 404
      : message === "AGENT_CHECKOUT_EXPIRED" ? 410
        : message === "FIREBASE_ADMIN_UNAVAILABLE" ? 503
          : 400;
    res.status(status).json({ error: message });
  }
});

const responderProxyAgente = (res: Response, response: AgentResponse) => {
  if (response.contentType.includes("application/json")) {
    res.status(response.status).json(response.body);
    return;
  }
  res.status(response.status).type(response.contentType).send(response.body);
};

const mapearStatusWhatsappAgente = (response: AgentResponse) => {
  const body = response.body && typeof response.body === "object" && !Array.isArray(response.body)
    ? response.body as Record<string, unknown>
    : {};
  if (response.status >= 300) {
    return {
      status: "disconnected",
      qr: null,
      lastError: String(body.error ?? `AGENT_GATEWAY_HTTP_${response.status}`),
    };
  }
  const ready = body.ready === true;
  const connected = body.connected === true;
  return {
    status: ready ? "ready" : connected ? "initializing" : "disconnected",
    qr: null,
    lastError: body.lastError ? String(body.lastError) : null,
    authStrategy: "remote",
    info: {
      wid: String(body.connectedWid ?? body.connectedNumber ?? "") || undefined,
      pushname: "Jatobá — Fazenda Vagafogo",
    },
  };
};

// O painel /agente conversa somente com o backend principal. O segredo entre
// servicos nunca e exposto no navegador.
app.get('/crm/agente/status', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/status"));
});

app.get('/crm/agente/operadores', exigirAdminCrm, async (_req, res) => {
  try {
    res.json({ operadores: await listarOperadoresInternosAgente() });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.get('/crm/agente/operadores-auditoria', exigirAdminCrm, async (req, res) => {
  try {
    res.json({ operacoes: await listarAuditoriaOperadoresAgente(req.query.limite) });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/crm/agente/operadores', exigirAdminCrm, async (req, res) => {
  try {
    const identity = obterIdentidadeAdminCrm(res);
    res.status(201).json({
      operador: await salvarOperadorInternoAgente(req.body ?? {}, identity.email ?? identity.uid),
    });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.patch('/crm/agente/operadores/:id', exigirAdminCrm, async (req, res) => {
  try {
    const identity = obterIdentidadeAdminCrm(res);
    res.json({
      operador: await atualizarOperadorInternoAgente(
        req.params.id,
        req.body ?? {},
        identity.email ?? identity.uid,
      ),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'AGENT_INTERNAL_OPERATOR_NOT_FOUND' ? 404 : 400).json({ error: message });
  }
});

app.delete('/crm/agente/operadores/:id', exigirAdminCrm, async (req, res) => {
  try {
    res.json(await excluirOperadorInternoAgente(req.params.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'AGENT_INTERNAL_OPERATOR_NOT_FOUND' ? 404 : 400).json({ error: message });
  }
});

app.get('/crm/agente/galeria', exigirAdminCrm, async (_req, res) => {
  try {
    res.json({ fotos: await listarGaleriaAgente() });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.delete('/crm/agente/galeria/:id', exigirAdminCrm, async (req, res) => {
  try {
    res.json(await excluirFotoGaleriaAgente(req.params.id));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.patch('/crm/agente/galeria/padroes/:id', exigirAdminCrm, async (req, res) => {
  try {
    res.json(await definirFotoPadraoGaleriaAgente(req.params.id, req.body?.ativo));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503
      : message === 'AGENT_GALLERY_DEFAULT_NOT_FOUND' ? 404
        : 400;
    res.status(status).json({ error: message });
  }
});

app.get('/crm/agente/qrcode', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/qrcode", { timeoutMs: 15_000 }));
});

app.post('/crm/agente/logout', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/logout", { method: "POST" }));
});

app.post('/crm/agente/reset', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/reset", { method: "POST" }));
});

app.post('/crm/agente/teste-whatsapp', exigirAdminCrm, async (req, res) => {
  const phone = String(req.body?.phone ?? "").replace(/\D/g, "").slice(0, 15);
  const text = String(req.body?.text ?? "").trim().slice(0, 4096);
  if (!phone || !text) {
    res.status(400).json({ error: "Informe telefone e mensagem." });
    return;
  }
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/test", {
    method: "POST",
    body: { phone, text },
  }));
});

app.get('/crm/agente/contatos', exigirAdminCrm, async (_req, res) => {
  const [gatewayResponse, siteContacts, dispatchSummaries] = await Promise.all([
    requestAgentService("gateway", "/api/contacts").catch(() => null),
    listarConversasSite(),
    listarResumosDisparosSite(),
  ]);
  const gatewayBody = gatewayResponse?.body && typeof gatewayResponse.body === "object" && !Array.isArray(gatewayResponse.body)
    ? gatewayResponse.body as Record<string, unknown>
    : {};
  const whatsappContacts = Array.isArray(gatewayBody.contacts)
    ? gatewayBody.contacts.map((contact) => ({ ...(contact as Record<string, unknown>), channel: "whatsapp" }))
    : [];
  const dispatchBySession = new Map(dispatchSummaries.map((item) => [item.sessionId, item]));
  const siteContactsWithFollowup = siteContacts.map((contact) => ({
    ...contact,
    followupStatus: estadoRetomadaSite(contact),
    ...((dispatchBySession.get(contact.sessionId)?.lastMessageAt || 0) > contact.lastMessageAt
      ? dispatchBySession.get(contact.sessionId) : {}),
  }));
  const contacts = ([...whatsappContacts, ...siteContactsWithFollowup] as Array<Record<string, unknown> & { lastMessageAt?: number }>)
    .sort((a, b) => Number(b.lastMessageAt ?? 0) - Number(a.lastMessageAt ?? 0));
  res.json({
    contacts,
    channels: {
      whatsapp: Boolean(gatewayResponse && gatewayResponse.status >= 200 && gatewayResponse.status < 300),
      site: true,
    },
  });
});

app.get('/crm/agente/contatos/:jid/mensagens', exigirAdminCrm, async (req, res) => {
  const after = Number.isFinite(Number(req.query.after)) ? Math.max(0, Number(req.query.after)) : 0;
  if (isSiteConversationJid(req.params.jid)) {
    const sessionId = siteSessionIdFromJid(req.params.jid);
    const conversation = await obterConversaSite(sessionId);
    if (!conversation) {
      res.status(404).json({ error: "SITE_CHAT_SESSION_NOT_FOUND" });
      return;
    }
    const legacy = conversation.whatsappContinuation;
    let dispatchMessages = await consultarDisparosSite(sessionId);
    if (legacy?.sentAt && legacy.phone && legacy.requestId && !dispatchMessages.some((item) => item.requestId === legacy.requestId)) {
      // Existing delivery proof lets the panel show the old site-to-WhatsApp
      // message too. This only restores the audit; it never sends a message.
      await registrarDisparoConfirmadoSite({ siteSessionIds: [sessionId], requestId: legacy.requestId,
        phone: legacy.phone, text: legacy.sentText || mensagemContinuacaoWhatsappLegada(conversation.name, legacy.context,
          legacy.sentRequestedHuman ?? legacy.requestedHuman, legacy.reason),
        dispatchKind: "continuacao_site", sentAt: legacy.sentAt, jid: legacy.gatewayJid });
      dispatchMessages = await consultarDisparosSite(sessionId);
    }
    const chatMessages = await listarMensagensConversaSite(sessionId, after);
    const messages = [...chatMessages, ...dispatchMessages.filter((item) => item.ts > after)]
      .sort((left, right) => left.ts - right.ts || left.id.localeCompare(right.id));
    await marcarConversaSiteLida(sessionId);
    res.json({ messages });
    return;
  }
  responderProxyAgente(res, await requestAgentService(
    "gateway",
    `/api/contacts/${encodeURIComponent(req.params.jid)}/messages?after=${after}`,
  ));
});

app.post('/crm/agente/contatos/:jid/modo', exigirAdminCrm, async (req, res) => {
  const mode = String(req.body?.mode ?? "").trim().toLowerCase();
  if (!['bot', 'human', 'blocked'].includes(mode)) {
    res.status(400).json({ error: "Modo invalido." });
    return;
  }
  const identity = obterIdentidadeAdminCrm(res);
  if (isSiteConversationJid(req.params.jid)) {
    try {
      const conversation = await alterarModoConversaSite(siteSessionIdFromJid(req.params.jid), {
        mode: mode as SiteConversationMode,
        reason: String(req.body?.reason ?? "").trim().slice(0, 250),
        updatedBy: identity.email ?? identity.uid,
      });
      res.json({ success: true, contact: conversation });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(message === "SITE_CHAT_SESSION_NOT_FOUND" ? 404 : 400).json({ error: message });
    }
    return;
  }
  responderProxyAgente(res, await requestAgentService(
    "gateway",
    `/api/contacts/${encodeURIComponent(req.params.jid)}/mode`,
    {
      method: "POST",
      body: {
        mode,
        reason: String(req.body?.reason ?? "").trim().slice(0, 250),
        phone: String(req.body?.phone ?? "").replace(/\D/g, "").slice(0, 15),
        name: String(req.body?.name ?? "").trim().slice(0, 120),
        updatedBy: identity.email ?? identity.uid,
      },
    },
  ));
});

app.post('/crm/agente/contatos/:jid/reprocessar', exigirAdminCrm, async (req, res) => {
  if (isSiteConversationJid(req.params.jid)) {
    res.status(409).json({ error: "No chat do site, envie a resposta manualmente ou devolva o atendimento à Jatobá." });
    return;
  }
  responderProxyAgente(res, await requestAgentService(
    "gateway",
    `/api/contacts/${encodeURIComponent(req.params.jid)}/reprocess`,
    { method: "POST", body: { limit: Math.max(1, Math.min(10, Number(req.body?.limit || 2))) } },
  ));
});

app.post('/crm/agente/contatos/:jid/enviar', exigirAdminCrm, async (req, res) => {
  const text = String(req.body?.text ?? "").trim().slice(0, 4096);
  const requestId = String(req.body?.requestId ?? "").trim().slice(0, 160);
  if (!text) {
    res.status(400).json({ error: "Mensagem vazia." });
    return;
  }
  if (isSiteConversationJid(req.params.jid)) {
    const sessionId = siteSessionIdFromJid(req.params.jid);
    const conversation = await obterConversaSite(sessionId);
    if (!conversation) {
      res.status(404).json({ error: "SITE_CHAT_SESSION_NOT_FOUND" });
      return;
    }
    if (conversation.mode !== "human") {
      res.status(409).json({ error: "Assuma o atendimento antes de responder." });
      return;
    }
    const stored = await registrarMensagemConversaSite(sessionId, {
      from: "agent",
      text,
      sourceId: `manual:${requestId || createHash("sha256").update(`${sessionId}\0${text}`).digest("hex")}`,
      name: conversation.name,
      phone: conversation.phone,
    });
    res.json({ success: true, message: stored.message });
    return;
  }
  responderProxyAgente(res, await requestAgentService("gateway", "/api/whatsapp/send", {
    method: "POST",
    body: { jid: req.params.jid, text, requestId },
  }));
});

app.post('/crm/agente/reservas/:id/reenviar-confirmacao', exigirAdminCrm, async (req, res) => {
  try {
    const resultado = await processarConfirmacaoReservaAgente(String(req.params.id ?? "").slice(0, 100), true);
    res.status(resultado.enviado || resultado.motivo === "ja_enviado" ? 200 : 409).json(resultado);
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.delete('/crm/agente/contatos/:jid/sessao', exigirAdminCrm, async (req, res) => {
  if (isSiteConversationJid(req.params.jid)) {
    const sessionId = siteSessionIdFromJid(req.params.jid);
    const conversation = await obterConversaSite(sessionId);
    if (!conversation) {
      res.status(404).json({ error: "SITE_CHAT_SESSION_NOT_FOUND" });
      return;
    }
    await removerConversaSite(sessionId);
    await finalizarLeadAgentePorEncerramento(conversation.phone).catch((error) => {
      console.error("[agent-leads] Falha ao finalizar lead do site apos encerramento manual:", error);
    });
    await requestAgentService("ai", `/api/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    }).catch((error) => {
      console.error("[agent] Falha ao descartar contexto do site apos encerramento manual:", error);
    });
    res.json({ success: true });
    return;
  }
  const response = await requestAgentService(
    "gateway",
    `/api/contacts/${encodeURIComponent(req.params.jid)}/session`,
    { method: "DELETE" },
  );
  if (response.status >= 200 && response.status < 300) {
    const phone = String(req.body?.phone ?? "").replace(/\D/g, "").slice(0, 15);
    await finalizarLeadAgentePorEncerramento(phone).catch((error) => {
      console.error("[agent-leads] Falha ao finalizar lead apos encerramento manual:", error);
    });
    if (phone) {
      await requestAgentService("ai", `/api/sessions/${encodeURIComponent(`whatsapp_${phone}`)}`, {
        method: "DELETE",
      }).catch((error) => {
        console.error("[agent] Falha ao descartar contexto efemero apos encerramento manual:", error);
      });
    }
  }
  responderProxyAgente(res, response);
});

app.get('/crm/agente/prompt', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("ai", "/api/prompt"));
});

app.post('/crm/agente/prompt', exigirAdminCrm, async (req, res) => {
  const prompt = String(req.body?.prompt ?? "").trim();
  if (!prompt || prompt.length > 50_000) {
    res.status(400).json({ error: "Prompt invalido." });
    return;
  }
  responderProxyAgente(res, await requestAgentService("ai", "/api/prompt", { method: "POST", body: { prompt } }));
});

app.get('/crm/agente/config', exigirAdminCrm, async (_req, res) => {
  responderProxyAgente(res, await requestAgentService("ai", "/api/config"));
});

app.post('/crm/agente/config', exigirAdminCrm, async (req, res) => {
  responderProxyAgente(res, await requestAgentService("ai", "/api/config", { method: "POST", body: req.body ?? {} }));
});

app.post('/crm/agente/testar', exigirAdminCrm, async (req, res) => {
  const pergunta = String(req.body?.pergunta ?? "").trim().slice(0, 4096);
  const sessionId = String(req.body?.session_id ?? "").trim().slice(0, 160);
  if (!pergunta) {
    res.status(400).json({ error: "Mensagem vazia." });
    return;
  }
  responderProxyAgente(res, await requestAgentService("ai", "/ask", {
    method: "POST",
    body: {
      pergunta,
      session_id: sessionId,
      mode: "test",
      telefone: "5500000000000",
      nome_contato: "Contato de teste",
    },
    timeoutMs: 100_000,
  }));
});

app.post('/crm/agente/testar-interno', exigirAdminCrm, async (req, res) => {
  const pergunta = String(req.body?.pergunta ?? "").trim().slice(0, 4096);
  const phone = String(req.body?.telefone ?? "").replace(/\D/g, "").slice(0, 15);
  const sessionId = String(req.body?.session_id ?? "").trim().slice(0, 160);
  if (!pergunta || !phone) {
    res.status(400).json({ error: "Informe operador e mensagem." });
    return;
  }
  responderProxyAgente(res, await requestAgentService("ai", "/ask", {
    method: "POST",
    body: {
      pergunta,
      session_id: sessionId || `teste-interno-${phone}`,
      mode: "test",
      telefone: phone,
      nome_contato: "Teste de acesso interno",
      internal_test: true,
    },
    timeoutMs: 100_000,
  }));
});

app.patch('/crm/agente/leads/:id', exigirAdminCrm, async (req, res) => {
  try {
    res.json(await atualizarLeadAgente(req.params.id, req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === "AGENT_LEAD_NOT_FOUND" ? 404 : 400).json({ error: message });
  }
});

app.delete('/crm/agente/leads/:id', exigirAdminCrm, async (req, res) => {
  try {
    res.json(await excluirLeadAgente(req.params.id));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.delete('/crm/agente/leads', exigirAdminCrm, async (_req, res) => {
  try {
    res.json(await excluirTodosLeadsAgente());
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

// Webhook test - resposta instantânea
app.get('/crm/agente/diagnostico', exigirAdminCrm, async (_req, res) => {
  const [gateway, ai] = await Promise.all([
    requestAgentService("gateway", "/api/whatsapp/status", { timeoutMs: 15_000 }),
    requestAgentService("ai", "/", { timeoutMs: 15_000 }),
  ]);
  let reservas = { ok: false, pacotes: 0, erro: null as string | null };
  try {
    const catalogo = await listarCatalogoAgente();
    reservas = { ok: true, pacotes: catalogo.pacotes.length + catalogo.combos.length, erro: null };
  } catch (error) {
    reservas.erro = error instanceof Error ? error.message : String(error);
  }
  let integridade: Awaited<ReturnType<typeof diagnosticarIntegridadeAgente>> | { ok: false; erro: string };
  try {
    integridade = await diagnosticarIntegridadeAgente(30);
  } catch (error) {
    integridade = { ok: false, erro: error instanceof Error ? error.message : String(error) };
  }
  res.json({
    ok: gateway.status < 400 && ai.status < 400 && reservas.ok,
    configuracao: {
      gatewayUrl: agentServiceConfigured("gateway"),
      aiUrl: agentServiceConfigured("ai"),
      tokenInterno: Boolean((process.env.AGENT_INTERNAL_API_TOKEN ?? "").trim()),
      firebasePrincipal: Boolean((process.env.FIREBASE_SERVICE_ACCOUNT ?? "").trim()),
      asaas: Boolean((process.env.ASAAS_API_KEY ?? "").trim()),
    },
    gateway: { ok: gateway.status < 400, status: gateway.status, dados: gateway.body },
    ai: { ok: ai.status < 400, status: ai.status, dados: ai.body },
    reservas,
    integridade,
  });
});

// Ferramentas consumidas exclusivamente pelo backend de IA. Nenhuma credencial
// do banco principal e compartilhada com o servico do agente.
app.get('/internal/agente/ferramentas/pacotes', exigirServicoAgente, async (_req, res) => {
  try {
    res.json(await listarCatalogoAgente());
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/ferramentas/consultar-reserva', exigirServicoAgente, async (req, res) => {
  try {
    res.set('Cache-Control', 'no-store');
    res.json(await consultarReservaClienteAgente(req.body ?? {}));
  } catch (error) {
    res.status(503).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/ferramentas/remarcacao', exigirServicoAgente, async (req, res) => {
  try { res.json(await solicitarRemarcacaoReserva(req.body ?? {})); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'RESCHEDULING_UNAVAILABLE';
    res.status(message.includes('IDENTITY') || message.includes('SESSION') ? 400 : 503).json({ error: message });
  }
});

app.post('/internal/agente/remarcacoes/contexto', exigirServicoAgente, async (req, res) => {
  try { res.json(await obterContextoRemarcacao(req.body ?? {})); }
  catch { res.status(503).json({ error: 'RESCHEDULING_CONTEXT_UNAVAILABLE' }); }
});

app.post('/internal/agente/remarcacoes/decidir', exigirServicoAgente, async (req, res) => {
  try { res.json(await decidirRemarcacaoReserva(req.body ?? {})); }
  catch { res.status(503).json({ error: 'RESCHEDULING_DECISION_UNAVAILABLE' }); }
});

// Operational QA only; these routes are never exposed as agent/customer tools.
app.post('/internal/agente/remarcacoes/teste', exigirServicoAgente, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await criarTesteRemarcacaoUira(req.body ?? {})); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'RESCHEDULE_TEST_UNAVAILABLE';
    res.status(/CONFIRMATION_REQUIRED|SOURCE_INVALID/.test(message) ? 400 : 503).json({ error: message });
  }
});

app.get('/internal/agente/remarcacoes/teste/:id', exigirServicoAgente, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  try { res.json(await consultarTesteRemarcacaoUira(req.params.id)); }
  catch (error) {
    const message = error instanceof Error ? error.message : 'RESCHEDULE_TEST_UNAVAILABLE';
    res.status(message === 'RESCHEDULE_TEST_NOT_FOUND' ? 404 : message.includes('INVALID') ? 400 : 503).json({ error: message });
  }
});

app.post('/internal/agente/operadores/contexto', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await obterContextoOperadorInternoAgente(req.body?.telefone));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/operadores/reservas', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await consultarReservasOperadorAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message.includes('ACCESS_DENIED') || message.includes('PERMISSION_DENIED') ? 403 : 400).json({ error: message });
  }
});

app.post('/internal/agente/operadores/disponibilidade', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await consultarDisponibilidadeOperadorAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message.includes('ACCESS_DENIED') || message.includes('PERMISSION_DENIED') ? 403 : 400).json({ error: message });
  }
});

app.post('/internal/agente/operadores/disponibilidade/alterar', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await alterarDisponibilidadeOperadorAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message.includes('ACCESS_DENIED') || message.includes('PERMISSION_DENIED') ? 403 : 400).json({ error: message });
  }
});

app.get('/internal/agente/ferramentas/galeria', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await obterFotosGaleriaParaAgente(req.query.categoria, req.query.limite));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/disponibilidade', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await simularReservaAgente(req.body ?? {}));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/ferramentas/preferencias-pos-reserva', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await atualizarPreferenciasPosReservaAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('PHONE_MISMATCH') ? 403 : message.includes('NOT_FOUND') ? 404 : 400;
    res.status(status).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/link-cartao', exigirServicoAgente, async (req, res) => {
  try {
    const campaignAttribution = await obterAtribuicaoCampanhaPorTelefone(req.body?.telefone).catch(() => ({}));
    const affiliateContextToken = process.env.AFFILIATES_ENABLED === 'true'
      ? await obterContextoAfiliadoSessao(req.body?.sessionId) : undefined;
    res.json(await criarLinkCartaoAgente({ ...(req.body ?? {}), ...campaignAttribution, affiliateContextToken }));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/link-pix-existente', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await criarLinkPixExistenteAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/lead', exigirServicoAgente, async (req, res) => {
  try {
    const operator = await obterContextoOperadorInternoAgente(req.body?.telefone);
    if (operator.autorizado) {
      res.json({ registrado: false, motivo: 'operador_interno' });
      return;
    }
    res.status(201).json(await registrarLeadAgente(req.body ?? {}));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/eventos/atendimento-resolvido', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await finalizarLeadAgentePorDuvidaResolvida(req.body?.telefone, req.body?.motivo));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/eventos/atendimento-humano', exigirServicoAgente, async (req, res) => {
  try {
    const alert = await enfileirarAlertaAtendimentoHumano(req.body ?? {});
    res.status(202).json({ recebido: true, notificacao: "whatsapp", ...alert });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message === "FIREBASE_ADMIN_UNAVAILABLE" ? 503 : message.startsWith("HANDOFF_") ? 400 : 500;
    res.status(status).json({ error: message });
  }
});

app.post('/internal/agente/eventos/retorno-bot', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await retornarLeadAgenteAoBot(req.body?.telefone));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/eventos/inatividade', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await registrarInatividadeLeadAgente(req.body?.telefone, req.body?.tentativa));
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/internal/agente/ferramentas/rascunho-reserva/obter', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await obterRascunhoReservaAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/rascunho-reserva/salvar', exigirServicoAgente, async (req, res) => {
  try {
    res.status(201).json(await salvarRascunhoReservaAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/ferramentas/rascunho-reserva/excluir', exigirServicoAgente, async (req, res) => {
  try {
    res.json(await excluirRascunhoReservaAgente(req.body ?? {}));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400).json({ error: message });
  }
});

app.post('/internal/agente/eventos/ack', exigirServicoAgente, async (req, res) => {
  const messageId = String(req.body?.messageId ?? "").trim().slice(0, 200);
  const ack = Number(req.body?.ack);
  if (!messageId || !Number.isFinite(ack)) {
    res.status(400).json({ error: "AGENT_ACK_INVALID" });
    return;
  }
  await registrarAckCampanhaExterno({ messageId, ack });
  res.status(202).json({ ok: true });
});

app.post('/internal/agente/eventos/inbound', exigirServicoAgente, async (req, res) => {
  const telefone = String(req.body?.telefone ?? "").replace(/\D/g, "").slice(0, 15);
  const mensagem = String(req.body?.mensagem ?? "").trim().slice(0, 4096);
  const messageId = String(req.body?.messageId ?? "").trim().slice(0, 200);
  if (!telefone || !mensagem || !messageId) {
    res.status(400).json({ error: "AGENT_INBOUND_INVALID" });
    return;
  }
  const operator = await obterContextoOperadorInternoAgente(telefone);
  if (operator.autorizado) {
    res.status(202).json({ ok: true, ignorado: 'operador_interno' });
    return;
  }
  await registrarRespostaCampanhaExterna({ telefone, mensagem, messageId, recebidoEm: new Date() });
  res.status(202).json({ ok: true });
});

const corrigirPixAgenteHandler = async (req: express.Request, res: Response) => {
  try {
    const result = await corrigirPixReservaAgente({
      ...(req.body ?? {}),
      ...(req.params.id ? { reservaId: req.params.id } : {}),
    });
    if (result.status === 'reconciling') {
      res.status(202).json(result);
      return;
    }
    if (result.status === 'updated') {
      try {
        await sincronizarPixReservaCorrigida(result.reservaId, result.cobranca.id, result.cobranca, result.snapshot);
        await concluirSincronizacaoPixCorrigido(result.reservaId, result.operationId);
        if (['CONFIRMED', 'RECEIVED', 'PAID'].includes(result.cobranca.status)) {
          await processarWebhookPagamento({ event: 'PAYMENT_RECEIVED', payment: {
            id: result.cobranca.id, billingType: 'PIX', status: result.cobranca.status,
            externalReference: result.reservaId, value: result.valor,
          } });
        }
      } catch {
        res.status(202).json({ status: 'reconciling', reservaId: result.reservaId,
          operationId: result.operationId, motivo: 'contextos_em_sincronizacao' });
        return;
      }
    }
    res.json(result);
  } catch (error) {
    const detail = error as { code?: unknown; statusCode?: unknown; message?: unknown };
    const status = typeof detail.statusCode === 'number' && detail.statusCode >= 400 && detail.statusCode <= 599 ? detail.statusCode : 400;
    res.status(status).json({ error: typeof detail.code === 'string' ? detail.code : 'AGENT_PIX_CORRECTION_FAILED' });
  }
};
app.post('/internal/agente/ferramentas/corrigir-pix', exigirServicoAgente, corrigirPixAgenteHandler);
app.post('/crm/agente/reservas/:id/corrigir-pix', exigirAdminCrm, corrigirPixAgenteHandler);

app.post('/internal/agente/ferramentas/criar-pix', exigirServicoAgente, async (req, res) => {
  const idempotencyKey = String(req.body?.idempotencyKey ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,127}$/.test(idempotencyKey)) {
    res.status(400).json({ error: "AGENT_PAYMENT_IDEMPOTENCY_KEY_INVALID" });
    return;
  }
  if (req.body?.creditCard || req.body?.creditCardHolderInfo) {
    res.status(400).json({ error: "AGENT_CARD_DATA_NOT_ACCEPTED" });
    return;
  }
  if (!reservaAgenteTemConfirmacaoResumo(req.body ?? {})) {
    res.status(400).json({ error: "AGENT_PAYMENT_SUMMARY_CONFIRMATION_REQUIRED" });
    return;
  }
  try {
    const requestedSessionId = String(req.body?.sessionId ?? "").slice(0, 100);
    const fromSiteChat = requestedSessionId.startsWith("site_");
    // A cobranca nunca confia no valor ou na composicao enviados pela IA. Tudo
    // e recalculado no sistema Vagafogo imediatamente antes de criar o PIX.
    const disponibilidade = await simularReservaAgente(req.body ?? {});
    if (!disponibilidade.disponivel) {
      res.status(409).json({ error: "AGENT_AVAILABILITY_CHANGED", disponibilidade });
      return;
    }
    if (!disponibilidade.prontoParaPagamento) {
      res.status(400).json({ error: "AGENT_RESERVATION_DATA_INCOMPLETE", requisitosPendentes: disponibilidade.requisitosPendentes });
      return;
    }
    const campaignAttribution = await obterAtribuicaoCampanhaPorTelefone(req.body?.telefone).catch(() => ({}));
    const categorias = disponibilidade.categoriasLegadas;
    const affiliateContextToken = process.env.AFFILIATES_ENABLED === 'true'
      ? await obterContextoAfiliadoSessao(requestedSessionId) : undefined;
    req.headers["idempotency-key"] = idempotencyKey;
    req.body = {
      ...(req.body ?? {}),
      affiliateContextToken,
      valor: disponibilidade.valor,
      atividade: disponibilidade.oferta.nome,
      participantes: disponibilidade.participantes,
      participantesPorTipo: disponibilidade.participantesPorTipo,
      adultos: categorias.adultos,
      bariatrica: categorias.bariatrica,
      criancas: categorias.criancas,
      naoPagante: categorias.naoPagantes,
      pacoteIds: disponibilidade.oferta.pacoteIds,
      comboId: disponibilidade.oferta.tipo === "combo" ? disponibilidade.oferta.id : null,
      horario: disponibilidade.horario,
      horariosPorPacote: disponibilidade.horariosPorPacote,
      gruposParticipacao: [{
        tipo: disponibilidade.oferta.tipo,
        refId: disponibilidade.oferta.id,
        nome: disponibilidade.oferta.nome,
        pacoteIds: disponibilidade.oferta.pacoteIds,
        participantesPorTipo: disponibilidade.participantesPorTipo,
        participantes: disponibilidade.participantes,
        idadesPorTipo: disponibilidade.idadesPorTipo,
      }],
      billingType: "PIX",
      creditCard: undefined,
      creditCardHolderInfo: undefined,
      atribuicao: {
        ...(req.body?.atribuicao && typeof req.body.atribuicao === "object" ? req.body.atribuicao : {}),
        sessionId: String(req.body?.sessionId ?? req.body?.atribuicao?.sessionId ?? "").slice(0, 100),
        sourceChannel: fromSiteChat ? "site" : "whatsapp",
        utmSource: fromSiteChat ? "site" : "whatsapp",
        utmMedium: fromSiteChat ? "jatoba" : "agente",
        utmCampaign: fromSiteChat ? "reserva_assistida_site" : "reserva_assistida",
        capturedAt: new Date().toISOString(),
        ...campaignAttribution,
      },
      ...(typeof req.body?.whatsappMarketingOptIn === "boolean"
        ? { whatsappMarketingOptIn: req.body.whatsappMarketingOptIn === true }
        : {}),
    };
    await criarCobrancaHandler(req, res);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

app.post('/webhook-test', exigirAdminCrm, (req, res) => {
  res.status(200).send('OK');
});

app.post("/criar-cobranca", criarCobrancaHandler);
app.post("/crm/jornadas/evento", express.text({ type: "text/plain", limit: "20kb" }), limitarEventosJornada, async (req, res) => {
  try {
    const payload = typeof req.body === "string" ? JSON.parse(req.body) : req.body ?? {};
    const resultado = await registrarEventoJornada(payload);
    res.status(202).json({ success: true, ...resultado });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === "FIREBASE_ADMIN_UNAVAILABLE" ? 503 : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});
app.use('/webhook', webhookRouter);
app.use('/api', apiRouter);
app.use('/crm/fiscal', fiscalRouter);

// Endpoint para testar atualização de status (apenas para debug)
app.post('/test-update-status/:reservaId', exigirAdminCrm, async (req, res) => {
  try {
    const { reservaId } = req.params;
    const { status } = req.body;
    
    const { doc, getDoc, updateDoc } = await import('firebase/firestore');
    const { db } = await import('../services/firebase');
    
    const reservaRef = doc(db, 'reservas', reservaId);
    const reservaSnap = await getDoc(reservaRef);
    const reservaAtual = reservaSnap.exists()
      ? (reservaSnap.data() as Record<string, any>)
      : {};
    await updateDoc(reservaRef, {
      status: status || 'pago',
      dataPagamento: new Date(),
      ...obterCamposRetencaoReservaNaAtualizacao({
        status: status || 'pago',
        confirmada: ['pago', 'confirmado'].includes(
          (status || 'pago').toString().trim().toLowerCase()
        ),
        criadoEm: reservaAtual.criadoEm,
      }),
    });
    
    res.json({ success: true, message: `Status atualizado para: ${status || 'pago'}` });
  } catch (error) {
    console.error('Erro ao atualizar status:', error);
    res.status(500).json({ error: 'Erro ao atualizar status' });
  }
});

// Endpoint para processar emails de confirmação
// Query params:
//   ?incluir_antigas=true  -> processa reservas com data anterior a hoje (cuidado!)
//   ?limite=N              -> limite de envios por execucao (default 50)
//   ?data_minima=YYYY-MM-DD -> so envia para reservas com data >= esta data
app.post('/process-emails', exigirAdminCrm, async (req, res) => {
  try {
    const incluirAntigas = req.query?.incluir_antigas === 'true';
    const limiteParam = Number(req.query?.limite ?? '');
    const limite = Number.isFinite(limiteParam) && limiteParam > 0 ? limiteParam : undefined;
    const dataMinimaParam = typeof req.query?.data_minima === 'string' ? req.query.data_minima : undefined;

    const resultado = await processarEmailsConfirmacaoPendentes({
      incluirAntigas,
      limite,
      dataMinima: dataMinimaParam,
    });
    res.json({ success: true, ...resultado });
  } catch (error: any) {
    console.error('Erro ao processar emails:', error);
    res.status(500).json({ error: error?.message || 'Erro desconhecido' });
  }
});

// Excluir varios emails da fila de uma vez
// Body: { reservaIds: string[] }
app.post('/emails/excluir-em-massa', exigirAdminCrm, async (req, res) => {
  try {
    const raw = (req.body as { reservaIds?: unknown })?.reservaIds;
    if (!Array.isArray(raw)) {
      res.status(400).json({ success: false, error: 'reservaIds deve ser um array.' });
      return;
    }
    const reservaIds = raw
      .map((id) => (typeof id === 'string' ? id.trim() : ''))
      .filter((id) => id.length > 0);
    if (reservaIds.length === 0) {
      res.status(400).json({ success: false, error: 'Informe ao menos 1 reserva.' });
      return;
    }
    const resultado = await excluirEmailsEmMassa(reservaIds);
    res.json({ success: true, ...resultado });
  } catch (error: any) {
    console.error('Erro ao excluir emails em massa:', error);
    res.status(500).json({ success: false, error: error?.message || 'Erro desconhecido' });
  }
});

app.get('/emails/fila', exigirAdminCrm, async (req, res) => {
  try {
    const limit = Number(req.query.limit ?? 200);
    const resultado = await listarFilaEmailsConfirmacao(
      Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 500) : 200,
    );
    res.json({ success: true, ...resultado });
  } catch (error: any) {
    console.error('Erro ao carregar fila de emails:', error);
    res.status(500).json({ error: error?.message || 'Erro desconhecido' });
  }
});

app.post('/emails/:reservaId/retry', exigirAdminCrm, async (req, res) => {
  try {
    const { reservaId } = req.params;
    const resultado = await tentarReenviarEmailConfirmacaoReserva(reservaId);

    if (resultado.enviado) {
      res.json({ success: true, ...resultado });
      return;
    }

    const status =
      resultado.motivo === "RESERVA_NAO_ENCONTRADA"
        ? 404
        : resultado.motivo === "LIMITE_ATINGIDO"
          ? 429
          : 400;

    res.status(status).json({ success: false, ...resultado });
  } catch (error: any) {
    console.error('Erro ao reenviar email:', error);
    res.status(500).json({ success: false, error: error?.message || 'Erro desconhecido' });
  }
});

app.post('/emails/:reservaId/excluir', exigirAdminCrm, async (req, res) => {
  try {
    const { reservaId } = req.params;
    const resultado = await excluirEmailDaFila(reservaId);

    if (resultado.excluido) {
      res.json({ success: true, ...resultado });
      return;
    }

    res.status(resultado.motivo === "RESERVA_NAO_ENCONTRADA" ? 404 : 400).json({
      success: false,
      ...resultado,
    });
  } catch (error: any) {
    console.error('Erro ao excluir email da fila:', error);
    res.status(500).json({ success: false, error: error?.message || 'Erro desconhecido' });
  }
});

// Boas-vindas via WhatsApp ao marcar chegada do cliente
app.get('/whatsapp/status', exigirAdminCrm, async (_req, res) => {
  const response = await requestAgentService("gateway", "/api/whatsapp/status", { timeoutMs: 15_000 });
  res.status(response.status >= 500 ? response.status : 200).json(mapearStatusWhatsappAgente(response));
});

app.get('/crm/campanhas/capacidade', exigirAdminCrm, async (_req, res) => {
  res.json(await obterCapacidadeCampanhasWhatsapp());
});

app.delete('/crm/campanhas/midia', exigirAdminCrm, async (req, res) => {
  try {
    await removerMidiaCampanhaWhatsapp(req.body?.storagePath, obterIdentidadeAdminCrm(res));
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});

app.post('/crm/campanhas', exigirAdminCrm, async (req, res) => {
  try {
    const resultado = await criarCampanhaWhatsapp(req.body ?? {}, obterIdentidadeAdminCrm(res));
    res.status(201).json({ success: true, ...resultado });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});

app.put('/crm/campanhas/:campanhaId', exigirAdminCrm, async (req, res) => {
  try {
    const resultado = await atualizarCampanhaWhatsapp(
      req.params.campanhaId,
      req.body ?? {},
      obterIdentidadeAdminCrm(res),
    );
    res.json({ success: true, ...resultado });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'CAMPAIGN_NOT_FOUND'
      ? 404
      : ['CAMPAIGN_EDIT_REQUIRES_DRAFT_OR_PAUSED', 'CAMPAIGN_AUDIENCE_LOCKED_AFTER_START'].includes(message)
        ? 409
        : message === 'FIREBASE_ADMIN_UNAVAILABLE'
          ? 503
          : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});

app.post('/crm/campanhas/teste-interno', exigirAdminCrm, async (req, res) => {
  try {
    const resultado = await enviarTesteInternoCampanhaWhatsapp(req.body ?? {}, obterIdentidadeAdminCrm(res));
    res.json({ success: resultado.enviado, ...resultado });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 400;
    res.status(statusCode).json({ success: false, error: message });
  }
});

app.post('/crm/campanhas/:campanhaId/:acao', exigirAdminCrm, async (req, res) => {
  try {
    const { campanhaId, acao } = req.params;
    if (acao === 'iniciar') await iniciarCampanhaWhatsapp(campanhaId);
    else if (acao === 'pausar') await pausarCampanhaWhatsapp(campanhaId);
    else if (acao === 'retomar') await retomarCampanhaWhatsapp(campanhaId);
    else if (acao === 'cancelar') await cancelarCampanhaWhatsapp(campanhaId);
    else if (acao === 'reenfileirar-erros') {
      const reenfileirados = await reenfileirarErrosCampanhaWhatsapp(campanhaId);
      res.json({ success: true, reenfileirados });
      return;
    } else {
      res.status(404).json({ success: false, error: 'CAMPAIGN_ACTION_NOT_FOUND' });
      return;
    }
    void processarFilaCampanhasWhatsapp();
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const statusCode = message === 'CAMPAIGN_NOT_FOUND' ? 404 : message === 'CAMPAIGN_SENDING_DISABLED' || message === 'FIREBASE_ADMIN_UNAVAILABLE' ? 503 : 409;
    res.status(statusCode).json({ success: false, error: message });
  }
});

app.post('/whatsapp/avisos-reserva/:reservaId/reenviar', exigirAdminCrm, async (req, res) => {
  try {
    await reenfileirarAvisoNovaReservaEquipe(req.params.reservaId);
    void processarAvisosNovaReservaEquipe();
    res.json({ success: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    res.status(message === 'RESERVATION_ALERT_NOT_FOUND' ? 404 : 500).json({ success: false, error: message });
  }
});

app.post('/whatsapp/start', exigirAdminCrm, async (_req, res) => {
  const current = await requestAgentService("gateway", "/api/whatsapp/status", { timeoutMs: 15_000 });
  const mapped = mapearStatusWhatsappAgente(current);
  if (mapped.status === "ready") {
    res.json(mapped);
    return;
  }
  const response = await requestAgentService("gateway", "/api/whatsapp/qrcode", { timeoutMs: 15_000 });
  const body = response.body && typeof response.body === "object" && !Array.isArray(response.body)
    ? response.body as Record<string, unknown>
    : {};
  if (response.status >= 400) {
    res.status(response.status).json({ status: "disconnected", qr: null, lastError: String(body.error ?? body.message ?? "QR_CODE_UNAVAILABLE") });
    return;
  }
  res.status(200).json({
    status: body.qrCode ? "qr" : "initializing",
    qr: body.qrCode ? String(body.qrCode) : null,
    lastError: null,
    authStrategy: "remote",
  });
});

app.post('/whatsapp/logout', exigirAdminCrm, async (_req, res) => {
  const response = await requestAgentService("gateway", "/api/whatsapp/logout", { method: "POST", timeoutMs: 30_000 });
  if (response.status >= 300) {
    responderProxyAgente(res, response);
    return;
  }
  res.json({ status: "disconnected", qr: null, lastError: null, authStrategy: "remote" });
});

app.post('/whatsapp/boas-vindas/:reservaId', exigirAdminCrm, async (req, res) => {
  try {
    const { reservaId } = req.params;
    if (!reservaId) {
      return res.status(400).json({ enviado: false, motivo: 'reserva_id_ausente' });
    }

    const { doc, getDoc, updateDoc } = await import('firebase/firestore');
    const { db } = await import('../services/firebase');

    const reservaRef = doc(db, 'reservas', reservaId);
    const reservaSnap = await getDoc(reservaRef);
    if (!reservaSnap.exists()) {
      return res.status(404).json({ enviado: false, motivo: 'reserva_nao_encontrada' });
    }

    const reserva = reservaSnap.data() as Record<string, any>;

    const validadeData = classificarDataDisparo(reserva.data ?? reserva.Data);
    if (validadeData !== "valido") {
      return res.status(409).json({
        enviado: false,
        motivo: validadeData === "expirado" ? "reserva_passada" : "data_reserva_invalida",
      });
    }

    if (reserva.whatsappBoasVindasEnviado === true) {
      return res.json({ enviado: false, motivo: 'ja_enviado' });
    }
    if (reserva.whatsappBoasVindasPendente === true) {
      return res.json({ enviado: false, motivo: 'envio_agendado' });
    }

    const prepared = await prepararBoasVindasWhatsapp(reservaId, reserva);
    const resultado = prepared.enviado && prepared.telefone && prepared.mensagem
      ? await enviarMensagemTransacionalPeloAgente(
        prepared.telefone,
        prepared.mensagem,
        `boas-vindas:${String(reserva.data ?? reserva.Data ?? "sem-data")}:${prepared.telefone}`,
        reserva.nome ?? reserva.Nome,
        {
          dataLimite: normalizarDataDisparo(reserva.data ?? reserva.Data),
          tipoDisparo: "boas_vindas_reserva",
        },
      )
      : prepared;

    if (resultado.enviado) {
      await updateDoc(reservaRef, {
        whatsappBoasVindasEnviado: true,
        dataWhatsappBoasVindas: new Date(),
        whatsappBoasVindasMensagem: resultado.mensagem ?? '',
      });
    } else if (resultado.motivo === "DISPATCH_PACED") {
      await updateDoc(reservaRef, {
        whatsappBoasVindasPendente: true,
        whatsappBoasVindasStatus: "aguardando",
        whatsappBoasVindasProximaTentativaEm: new Date(Date.now() + Math.max(1000, resultado.retryAfterMs ?? 60_000)),
      });
    }

    res.json(resultado);
  } catch (error: any) {
    console.error('Erro ao enviar boas-vindas WhatsApp:', error);
    res.status(500).json({ enviado: false, motivo: error?.message || 'erro' });
  }
});

// Reenvio manual de confirmacao WhatsApp (caso o webhook tenha falhado, por ex)
app.post('/whatsapp/confirmacao/:reservaId', exigirAdminCrm, async (req, res) => {
  try {
    const { reservaId } = req.params;
    if (!reservaId) {
      return res.status(400).json({ enviado: false, motivo: 'reserva_id_ausente' });
    }

    const resultado = await processarConfirmacaoReservaWhatsapp(reservaId, true);
    res.json(resultado);
  } catch (error: any) {
    console.error('Erro ao enviar confirmacao WhatsApp:', error);
    res.status(500).json({ enviado: false, motivo: error?.message || 'erro' });
  }
});

app.post('/send-email', exigirAdminCrm, async (req, res) => {
  try {
    const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
    const subject = typeof req.body?.subject === 'string' ? req.body.subject.trim() : '';
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';

    if (!to || !subject || !message) {
      res.status(400).json({
        success: false,
        error: 'Informe destinatario, assunto e mensagem.',
      });
      return;
    }

    const resultado = await enviarEmailManual({ to, subject, message });
    if (!resultado.enviado) {
      res.status(400).json({
        success: false,
        error:
          resultado.motivo === 'MISSING_CONFIG'
            ? 'SMTP nao configurado.'
            : 'Envio de email desabilitado.',
      });
      return;
    }

    res.json({ success: true });
  } catch (error: any) {
    console.error('Erro ao enviar email manual:', error);
    res.status(500).json({ success: false, error: error?.message || 'Erro ao enviar email' });
  }
});

// Endpoint para testar webhook
app.post('/test-webhook', exigirAdminCrm, (req, res) => {
  const mockWebhookData = {
    event: 'PAYMENT_CONFIRMED',
    payment: {
      id: 'test-payment-id',
      status: 'CONFIRMED',
      billingType: 'CREDIT_CARD',
      externalReference: req.body.reservaId || 'test-reserva-id'
    }
  };
  
  // Simular chamada do webhook
  fetch(`${req.protocol}://${req.get('host')}/webhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(mockWebhookData)
  }).then(() => {
    res.json({ success: true, message: 'Webhook de teste enviado' });
  }).catch(error => {
    res.status(500).json({ error: error.message });
  });
});

const jsonBodyErrorHandler: ErrorRequestHandler = (error: any, _req, res, next) => {
  if (error?.type === "entity.too.large") {
    res.status(413).json({
      error: "O corpo da requisicao excede o tamanho maximo permitido.",
      code: "PAYLOAD_TOO_LARGE",
    });
    return;
  }
  if (error instanceof SyntaxError && (error as any).type === "entity.parse.failed") {
    res.status(400).json({
      error: "O corpo JSON da requisicao e invalido.",
      code: "INVALID_JSON",
    });
    return;
  }
  next(error);
};

app.use(jsonBodyErrorHandler);

const port = process.env.PORT || 3001;

const startServer = async () => {
  if (process.env.AFFILIATES_ENABLED === 'true' || process.env.BACKEND_FIREBASE_AUTH_REQUIRED === 'true') {
    await initializeBackendFirebaseAuth();
  }
  app.listen(port, async () => {
  console.log(`Servidor rodando na porta ${port}`);
  void limparConversasSiteExpiradas().catch((error) => console.error("[site-chat] Falha na limpeza inicial:", error));
  const siteChatCleanupTimer = setInterval(
    () => void limparConversasSiteExpiradas().catch((error) => console.error("[site-chat] Falha na limpeza periodica:", error)),
    60 * 60 * 1000,
  );
  siteChatCleanupTimer.unref();
  iniciarProcessadorLembretesReservaSite();
  iniciarProcessadorAlertasAtendimentoHumano();
  iniciarProcessadorRemarcacoes();
  iniciarProcessadorDisparosSite();
  iniciarLimpezaAutomaticaReservas();
  try {
    const migrada = await garantirConfiguracaoAutomacoesWhatsapp();
    if (migrada) console.log("[whatsapp] Automacoes transacionais habilitadas e configuradas.");
  } catch (error) {
    console.error("[whatsapp] Falha ao garantir configuracao das automacoes:", error);
  }
  try {
    const limpeza = await limparFilasWhatsappVencidas();
    if (limpeza.total > 0) {
      console.log(`[whatsapp][filas] ${limpeza.total} disparo(s) vencido(s) retirado(s) antes de iniciar os processadores.`);
    }
  } catch (error) {
    console.error("[whatsapp][filas] Falha na limpeza inicial de disparos vencidos:", error);
  }
  iniciarLimpezaFilasWhatsappVencidas();
  iniciarProcessadorAvisosNovaReserva();
  iniciarProcessadorConfirmacoesReservaWhatsapp();
  iniciarProcessadorAgradecimentosPendentes();
  iniciarProcessadorLembretesWhatsappDoDia();
  iniciarProcessadorCampanhasWhatsapp();
  iniciarFinalizadorLeadsAgente();
  iniciarProcessadorConfirmacoesReservaAgente();
  iniciarFilaFiscal();
  iniciarFiscalReservas();
  iniciarFilaPdv();
  console.log("[whatsapp] Campanhas e automações usam o gateway Baileys já ativo no Agente; Chromium local removido.");

  const asaasKey = (process.env.ASAAS_API_KEY ?? "").trim();
  const splitWalletId = (process.env.ASAAS_SPLIT_WALLET_ID ?? "").trim();
  const splitPercentual = (process.env.ASAAS_SPLIT_PERCENTUAL ?? "").trim();

  console.log("Asaas config:", {
    apiKey: asaasKey ? "SIM" : "NÃO",
    splitWalletId: splitWalletId
      ? `${splitWalletId.slice(0, 8)}...${splitWalletId.slice(-4)}`
      : "NÃO",
    splitPercentual: splitPercentual || "N/A",
  });

  });
};
void startServer().catch(() => {
  console.error('[startup] Não foi possível autenticar o serviço de reservas.');
  process.exitCode = 1;
});
