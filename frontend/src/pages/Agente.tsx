import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { signOut } from "firebase/auth";
import { collection, onSnapshot } from "firebase/firestore";
import { useNavigate } from "react-router-dom";
import {
  FaArrowLeft,
  FaBan,
  FaBars,
  FaBell,
  FaChartLine,
  FaCheckCircle,
  FaClock,
  FaCog,
  FaComments,
  FaEdit,
  FaEye,
  FaEyeSlash,
  FaHeadset,
  FaImage,
  FaPaperPlane,
  FaPlug,
  FaQrcode,
  FaRobot,
  FaSave,
  FaSearch,
  FaShieldAlt,
  FaSignOutAlt,
  FaSyncAlt,
  FaTimes,
  FaTrash,
  FaUnlink,
  FaUser,
  FaVolumeMute,
  FaVolumeUp,
  FaWhatsapp,
} from "react-icons/fa";
import type { IconType } from "react-icons";
import { auth, db } from "../../firebase";
import logo from "../assets/logo.jpg";
import "./Agente.css";

type TabKey = "overview" | "sessions" | "internal" | "leads" | "gallery" | "whatsapp" | "prompt" | "diagnostics" | "settings";
type ContactMode = "bot" | "human" | "blocked";

type AgentStatus = {
  connected?: boolean;
  ready?: boolean;
  build?: string;
  connectedNumber?: string | null;
  lastState?: string | null;
  lastError?: string | null;
  lastMessageAt?: string | null;
  privacy?: { conversationStorage?: string; ttlSeconds?: number; firestoreMessages?: boolean; mediaBinariesStored?: boolean };
  contactControls?: { ready?: boolean; lastError?: string | null };
};

type Contact = {
  id: string;
  jid: string;
  name?: string | null;
  phone?: string | null;
  lastMessage?: string;
  lastMessageAt?: number;
  lastFrom?: string;
  status?: ContactMode;
  mode?: ContactMode;
  unread?: number;
  blockReason?: string | null;
  controlUpdatedAt?: number | null;
  handoffPending?: boolean;
  handoffRequestedAt?: number | null;
  channel?: "whatsapp" | "site";
  sessionId?: string;
  followupStatus?: string;
  bookingFollowup?: {
    lastClientAt?: number;
    lastAttemptAt?: number | null;
    sentAt?: number | null;
    lastError?: string | null;
  } | null;
};

type Message = {
  id: string;
  from: "client" | "bot" | "agent";
  text: string;
  ts: number;
  mediaType?: string;
};

type AgentConfig = {
  typingEnabled: boolean;
  replyDelayMs: number;
  typingMsPerChar: number;
  typingMinMs: number;
  typingMaxMs: number;
  followupStartTime: string;
  followupEndTime: string;
  followupTimezone: string;
  humanHandoffAutoReturnMinutes: number;
  inactivityEnabled: boolean;
  inactivityFirstMinutes: number;
  inactivitySecondMinutes: number;
  inactivitySuspendMinutes: number;
  inactivityFirstMessage: string;
  inactivitySecondMessage: string;
  inactivitySuspendMessage: string;
  audioNoticeEnabled: boolean;
  audioNoticeCooldownMinutes: number;
  audioNoticeText: string;
};

type AgentLead = {
  id: string;
  sessionId?: string;
  phone: string;
  channels: string[];
  name?: string;
  stage: string;
  outcome: string;
  reason?: string;
  activities: string[];
  desiredDate?: string;
  participants?: number;
  estimatedValue?: number;
  paymentMethod?: string;
  reservationId?: string;
  marketingOptIn: boolean;
  nextAction?: string;
  summary?: string;
  updatedAt?: string;
  recordState: "em_atendimento" | "aguardando_pagamento" | "finalizado";
  isFinalized: boolean;
  finalizeAt?: string;
  finalizedAt?: string;
  cycle: number;
  followupAttempts: number;
  suspendedByInactivity: boolean;
  isTest: boolean;
};

type InternalPermissionKey =
  | "consultarReservasConfirmadas"
  | "consultarReservasPendentes"
  | "consultarReservasCanceladas"
  | "consultarDisponibilidade"
  | "alterarDia"
  | "alterarExperiencia"
  | "alterarHorario"
  | "ajustarVagasExtras"
  | "verDadosPessoais"
  | "verFinanceiro";
type InternalPermissions = Record<InternalPermissionKey, boolean>;
type InternalOperator = {
  id: string;
  nome: string;
  telefone: string;
  ativo: boolean;
  permissoes: InternalPermissions;
  atualizadoEm?: string;
  atualizadoPor?: string;
};
type InternalAuditEntry = {
  id: string;
  operadorNome: string;
  operadorTelefone: string;
  acao: string;
  resumo: string;
  criadoEm?: string;
};

type GalleryCategory = "brunch" | "trilha" | "espacos" | "combo" | "educacao_ambiental";
type GalleryPhoto = {
  id: string;
  categoria: GalleryCategory;
  titulo: string;
  legenda?: string | null;
  mimeType: string;
  filename: string;
  sizeBytes: number;
  ativo: boolean;
  previewUrl?: string;
  padrao?: boolean;
};

const API_BASE = import.meta.env.VITE_API_BASE ?? "https://vagafogo-production.up.railway.app";

const tabs: Array<{ key: TabKey; label: string; icon: IconType }> = [
  { key: "overview", label: "Visão geral", icon: FaRobot },
  { key: "sessions", label: "Atendimentos", icon: FaHeadset },
  { key: "internal", label: "Acessos internos", icon: FaShieldAlt },
  { key: "leads", label: "Leads gerados", icon: FaChartLine },
  { key: "gallery", label: "Galeria", icon: FaImage },
  { key: "whatsapp", label: "WhatsApp", icon: FaWhatsapp },
  { key: "prompt", label: "Assistente", icon: FaEdit },
  { key: "diagnostics", label: "Diagnóstico", icon: FaPlug },
  { key: "settings", label: "Comportamento", icon: FaCog },
];

const titles: Record<TabKey, { title: string; subtitle: string }> = {
  overview: { title: "Agente Vagafogo", subtitle: "Atendimento, privacidade e operação do WhatsApp e do site em um só lugar." },
  sessions: { title: "Atendimentos ativos", subtitle: "Acompanhe WhatsApp e site, assuma conversas ou devolva-as à Jatobá." },
  internal: { title: "Acessos internos", subtitle: "Autorize números da equipe a consultar e operar o sistema pelo WhatsApp." },
  leads: { title: "Leads em acompanhamento", subtitle: "Leads do site e do WhatsApp ficam no CRM; as conversas são guardadas separadamente por até 7 dias." },
  gallery: { title: "Galeria do agente", subtitle: "Cadastre as fotos que a Jatobá pode enviar durante o atendimento." },
  whatsapp: { title: "Conexão do WhatsApp", subtitle: "Conecte o número do agente e valide o envio antes de operar." },
  prompt: { title: "Assistente e prompt", subtitle: "Ajuste o comportamento da IA e teste sem enviar mensagens reais." },
  diagnostics: { title: "Diagnóstico dos serviços", subtitle: "Verificação sob demanda da integração entre os serviços." },
  settings: { title: "Comportamento de envio", subtitle: "Configure espera e simulação de digitação para respostas naturais." },
};

async function api(path: string, options: RequestInit = {}) {
  const token = await auth.currentUser?.getIdToken();
  const headers = new Headers(options.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (options.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const contentType = response.headers.get("content-type") ?? "";
  const data = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) {
    const detail = typeof data === "object" && data
      ? String((data as { error?: string; detail?: string }).detail || (data as { error?: string }).error || "")
      : String(data || "");
    throw new Error(detail || `HTTP ${response.status}`);
  }
  return data;
}

const contactMode = (contact?: Contact | null): ContactMode => contact?.mode || contact?.status || "bot";
const isPendingHandoff = (contact?: Contact | null) => Boolean(contact?.handoffPending && contactMode(contact) === "human");
const handoffKey = (contact: Contact) => `${contact.jid}:${contact.handoffRequestedAt || contact.controlUpdatedAt || 0}`;
const contactChannel = (contact?: Contact | null): "whatsapp" | "site" => contact?.channel === "site" || contact?.jid?.startsWith("site:") ? "site" : "whatsapp";
const contactPhone = (contact?: Contact | null) => contact?.phone || contact?.jid?.split("@")[0]?.split(":")[0] || "";
const contactName = (contact?: Contact | null) => contact?.name || contactPhone(contact) || "Contato";
const timeLabel = (value?: number) => value ? new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "";
const siteFollowupLabel = (contact: Contact) => {
  const progress = contact.bookingFollowup;
  const status = contact.followupStatus;
  if (status === "enviada") return `Lembrete enviado${progress?.sentAt ? ` às ${timeLabel(progress.sentAt)}` : ""}.`;
  if (status === "aguardando_15_min") return `Lembrete previsto para ${progress?.lastClientAt ? timeLabel(progress.lastClientAt + 15 * 60_000) : "15 minutos após a última resposta"}, se o cliente não voltar.`;
  if (status === "pronta") return "Lembrete pronto; aguardando a próxima verificação de envio.";
  if (status === "aguardando_nova_tentativa") return "O envio não foi confirmado. Uma nova tentativa será feita automaticamente.";
  if (status === "sem_whatsapp") return "Sem WhatsApp válido para enviar o lembrete.";
  if (status === "sem_autorizacao") return "Lembrete desativado para este atendimento.";
  if (status === "atendimento_pausado") return "Lembrete pausado porque o atendimento está com a equipe.";
  if (status === "aguardando_bot") return "Aguardando a resposta da Jatobá antes de contar a inatividade.";
  if (status === "sessao_expirada") return "A sessão de 2 horas expirou; o link antigo não será enviado.";
  if (status === "data_passada" || status === "visita_proxima") return "Lembrete não enviado para evitar mensagem após ou perto da visita.";
  return "Aguardando o andamento do atendimento.";
};
const siteFollowupErrorLabel = (error?: string | null) => {
  if (!error) return "";
  if (/WhatsApp nao conectado/i.test(error)) return " O WhatsApp do agente está desconectado.";
  if (/DISPATCH_PACED/i.test(error)) return " O envio está aguardando o intervalo de segurança.";
  if (/CONTACT_BLOCKED/i.test(error)) return " O contato está bloqueado.";
  return ` Última falha: ${error}.`;
};
const dateTimeLabel = (value?: string | number | null) => value ? new Date(value).toLocaleString("pt-BR") : "—";
const normalizeTimestamp = (value: unknown) => {
  if (!value) return undefined;
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value && "toDate" in value && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
};
const numericValue = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};
const normalizedLeadToken = (value: unknown) => String(value ?? "")
  .normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "")
  .trim()
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, "_")
  .replace(/^_+|_+$/g, "");
const canonicalLeadStage = (value: unknown) => {
  const stage = normalizedLeadToken(value);
  if (["contato_iniciado", "interesse_identificado", "cotacao", "dados_em_coleta", "aguardando_confirmacao", "pagamento_pendente", "concluida", "atendimento_humano", "atendimento_concluido", "encerrado_sem_reserva"].includes(stage)) return stage;
  if (/conclu|confirmad|reserva_realizada|pagamento_aprovado/.test(stage)) return "concluida";
  if (/humano/.test(stage)) return "atendimento_humano";
  if (/encerr|perdid|desist|sem_interesse/.test(stage)) return "encerrado_sem_reserva";
  if (/pagamento|pix|cobranca/.test(stage)) return "pagamento_pendente";
  if (/aguard.*confirm/.test(stage)) return "aguardando_confirmacao";
  if (/dado|colet/.test(stage)) return "dados_em_coleta";
  if (/cotac|disponib|orcamento/.test(stage)) return "cotacao";
  if (/interess/.test(stage)) return "interesse_identificado";
  return "contato_iniciado";
};
const canonicalLeadOutcome = (value: unknown) => {
  const outcome = normalizedLeadToken(value);
  if (["em_andamento", "aguardando_cliente", "pagamento_pendente", "reserva_confirmada", "duvida_resolvida", "nao_convertido", "atendimento_humano"].includes(outcome)) return outcome;
  if (/reserva_confirm|pagamento_(aprovado|confirmado)|pago|conclu/.test(outcome)) return "reserva_confirmada";
  if (/humano/.test(outcome)) return "atendimento_humano";
  if (/nao_convert|perdid|encerr|desist|sem_interesse/.test(outcome)) return "nao_convertido";
  if (/pagamento|pix|cobranca/.test(outcome)) return "pagamento_pendente";
  if (/aguard/.test(outcome)) return "aguardando_cliente";
  return "em_andamento";
};
const phoneDigits = (value: string) => value.replace(/\D/g, "").slice(0, 13);
const canonicalLeadPhoneKey = (value: string) => {
  const digits = phoneDigits(value);
  if (digits.length === 12 && digits.startsWith("55") && /^[6-9]$/.test(digits[4] ?? "")) {
    return `${digits.slice(0, 4)}9${digits.slice(4)}`;
  }
  return digits;
};
const formatPhone = (value?: string | null) => {
  let digits = phoneDigits(value ?? "");
  if (!digits) return "";
  if (!digits.startsWith("55") && digits.length <= 11) digits = `55${digits}`;
  const country = digits.slice(0, 2);
  const area = digits.slice(2, 4);
  const local = digits.slice(4);
  const first = local.length > 8 ? local.slice(0, 5) : local.slice(0, 4);
  const last = local.length > 8 ? local.slice(5, 9) : local.slice(4, 8);
  return `+${country}${area ? ` (${area}` : ""}${area.length === 2 ? ")" : ""}${first ? ` ${first}` : ""}${last ? `-${last}` : ""}`;
};

export function Agente() {
  const navigate = useNavigate();
  const [tab, setTab] = useState<TabKey>("overview");
  const [mobileMenu, setMobileMenu] = useState(false);
  const [status, setStatus] = useState<AgentStatus>({});
  const [statusLoading, setStatusLoading] = useState(true);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [contactsLoading, setContactsLoading] = useState(true);
  const [leads, setLeads] = useState<AgentLead[]>([]);
  const [leadsLoading, setLeadsLoading] = useState(true);
  const [leadsError, setLeadsError] = useState("");
  const [selectedJid, setSelectedJid] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const selectedJidRef = useRef<string | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [soundReady, setSoundReady] = useState(false);
  const soundEnabledRef = useRef(true);
  const audioContextRef = useRef<AudioContext | null>(null);
  const heardHandoffsRef = useRef(new Set<string>());

  const selected = useMemo(() => contacts.find((item) => item.jid === selectedJid) ?? null, [contacts, selectedJid]);
  const operational = Boolean(status.ready && status.contactControls?.ready !== false);
  const pendingHandoffs = useMemo(() => contacts.filter(isPendingHandoff), [contacts]);

  const playHandoffSound = useCallback(async (allowUnlock = false) => {
    try {
      const context = audioContextRef.current ?? new window.AudioContext();
      audioContextRef.current = context;
      if (context.state !== "running" && allowUnlock) await context.resume();
      if (context.state !== "running") return;
      setSoundReady(true);
      const now = context.currentTime;
      [0, 0.18].forEach((delay, index) => {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "sine";
        oscillator.frequency.value = index === 0 ? 660 : 880;
        gain.gain.setValueAtTime(0.0001, now + delay);
        gain.gain.exponentialRampToValueAtTime(0.11, now + delay + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.22);
        oscillator.connect(gain).connect(context.destination);
        oscillator.start(now + delay);
        oscillator.stop(now + delay + 0.23);
      });
    } catch {
      setSoundReady(false);
    }
  }, []);

  useEffect(() => {
    const unlockSound = () => {
      if (!soundEnabledRef.current || !window.AudioContext) return;
      try {
        const context = audioContextRef.current ?? new window.AudioContext();
        audioContextRef.current = context;
        if (context.state !== "running") void context.resume().then(() => setSoundReady(true)).catch(() => setSoundReady(false));
        else setSoundReady(true);
      } catch { setSoundReady(false); }
    };
    window.addEventListener("pointerdown", unlockSound);
    window.addEventListener("keydown", unlockSound);
    return () => {
      window.removeEventListener("pointerdown", unlockSound);
      window.removeEventListener("keydown", unlockSound);
      const context = audioContextRef.current;
      audioContextRef.current = null;
      void context?.close();
    };
  }, []);

  useEffect(() => {
    if (!pendingHandoffs.length) return;
    const originalTitle = document.title;
    document.title = `(${pendingHandoffs.length}) Atendimento humano · ${originalTitle}`;
    return () => { document.title = originalTitle; };
  }, [pendingHandoffs.length]);

  useEffect(() => {
    selectedJidRef.current = selectedJid;
  }, [selectedJid]);

  const loadStatus = useCallback(async (quiet = false) => {
    if (!quiet) setStatusLoading(true);
    try {
      const data = await api("/crm/agente/status") as AgentStatus;
      setStatus(data);
    } catch (caught) {
      setStatus({ lastError: caught instanceof Error ? caught.message : "Serviço indisponível" });
    } finally {
      setStatusLoading(false);
    }
  }, []);

  const loadContacts = useCallback(async (quiet = false) => {
    if (!quiet) setContactsLoading(true);
    try {
      const data = await api("/crm/agente/contatos") as { contacts?: Contact[] };
      const nextContacts = Array.isArray(data.contacts) ? data.contacts : [];
      const newHandoffs = nextContacts.filter(isPendingHandoff).filter((contact) => !heardHandoffsRef.current.has(handoffKey(contact)));
      newHandoffs.forEach((contact) => heardHandoffsRef.current.add(handoffKey(contact)));
      setContacts(nextContacts);
      if (newHandoffs.length && soundEnabledRef.current) void playHandoffSound();
    } catch (caught) {
      if (!quiet) setError(caught instanceof Error ? caught.message : "Não foi possível carregar os contatos.");
    } finally {
      setContactsLoading(false);
    }
  }, [playHandoffSound]);

  useEffect(() => {
    void loadStatus();
    void loadContacts();
    const statusTimer = window.setInterval(() => void loadStatus(true), 8_000);
    const contactsTimer = window.setInterval(() => void loadContacts(true), 4_000);
    return () => {
      window.clearInterval(statusTimer);
      window.clearInterval(contactsTimer);
    };
  }, [loadContacts, loadStatus]);

  useEffect(() => onSnapshot(collection(db, "crm_leads_agente"), (snapshot) => {
    const next = snapshot.docs.map((document) => {
      const raw = document.data() as Record<string, unknown>;
      const sessionId = raw.sessionId ? String(raw.sessionId) : undefined;
      const sessionPhone = sessionId?.match(/^whatsapp_(\d{10,15})$/)?.[1];
      const rawPhone = String(raw.telefone ?? "");
      const isLegacyLid = Boolean(sessionId?.includes("@lid"));
      const stage = canonicalLeadStage(raw.etapa);
      const outcome = canonicalLeadOutcome(raw.resultado);
      const storedState = String(raw.estadoRegistro ?? "");
      const isFinalized = raw.finalizado === true
        || storedState === "finalizado"
        || Boolean(raw.finalizadoEm)
        || outcome === "reserva_confirmada"
        || outcome === "duvida_resolvida"
        || outcome === "nao_convertido";
      const recordState = isFinalized
        ? "finalizado"
        : storedState === "aguardando_pagamento" || stage === "pagamento_pendente" || outcome === "pagamento_pendente"
          ? "aguardando_pagamento"
          : "em_atendimento";
      return {
        id: document.id,
        sessionId,
        phone: sessionPhone || (isLegacyLid ? "" : rawPhone),
        channels: Array.isArray(raw.canaisAtendimento)
          ? raw.canaisAtendimento.map(String)
          : [String(raw.canal ?? (sessionId?.startsWith("site_") ? "site" : "whatsapp"))],
        name: raw.nome ? String(raw.nome) : undefined,
        stage,
        outcome,
        reason: raw.motivo ? String(raw.motivo) : undefined,
        activities: Array.isArray(raw.atividades) ? raw.atividades.map(String) : [],
        desiredDate: raw.dataDesejada ? String(raw.dataDesejada) : undefined,
        participants: numericValue(raw.participantes),
        estimatedValue: numericValue(raw.valorEstimado),
        paymentMethod: raw.formaPagamento ? String(raw.formaPagamento) : undefined,
        reservationId: raw.reservaId ? String(raw.reservaId) : undefined,
        marketingOptIn: raw.marketingOptIn === true,
        nextAction: raw.proximaAcao ? String(raw.proximaAcao) : undefined,
        summary: raw.resumo ? String(raw.resumo) : undefined,
        updatedAt: normalizeTimestamp(raw.atualizadoEm ?? raw.criadoEm),
        recordState,
        isFinalized,
        finalizeAt: normalizeTimestamp(raw.finalizarApos),
        finalizedAt: normalizeTimestamp(raw.finalizadoEm),
        cycle: Math.max(1, numericValue(raw.cicloAtendimento) ?? 1),
        followupAttempts: Math.min(2, Math.max(0, numericValue(raw.tentativasRetomada) ?? 0)),
        suspendedByInactivity: raw.suspensoPorInatividade === true,
        isTest: raw.teste === true,
      } satisfies AgentLead;
    }).sort((a, b) => String(b.updatedAt ?? "").localeCompare(String(a.updatedAt ?? "")));
    const unique = new Map<string, AgentLead>();
    next.forEach((lead) => {
      const normalizedPhone = canonicalLeadPhoneKey(lead.phone);
      const nameAndIntent = `${normalizedLeadToken(lead.name)}:${lead.desiredDate || ""}:${lead.activities.map(normalizedLeadToken).sort().join(",")}`;
      const key = normalizedPhone ? `telefone:${normalizedPhone}` : lead.sessionId?.startsWith("site_") ? `site:${lead.sessionId}` : nameAndIntent !== "::" ? `contexto:${nameAndIntent}` : lead.sessionId || lead.id;
      if (!unique.has(key)) unique.set(key, lead);
    });
    setLeads(Array.from(unique.values()));
    setLeadsError("");
    setLeadsLoading(false);
  }, () => {
    setLeadsError("Não foi possível carregar os leads estruturados.");
    setLeadsLoading(false);
  }), []);

  const showMessage = useCallback((text: string) => {
    setError("");
    setNotice(text);
    window.setTimeout(() => setNotice(""), 4_000);
  }, []);

  const showError = useCallback((caught: unknown) => {
    setNotice("");
    setError(caught instanceof Error ? caught.message : "Não foi possível concluir a ação.");
  }, []);

  const selectTab = (next: TabKey) => {
    setTab(next);
    setMobileMenu(false);
  };

  const modeCounts = useMemo(() => contacts.reduce((acc, item) => {
    acc[contactMode(item)] += 1;
    return acc;
  }, { bot: 0, human: 0, blocked: 0 }), [contacts]);

  return (
    <div className="agent-app">
      <button className="agent-mobile-menu" onClick={() => setMobileMenu(true)} aria-label="Abrir menu"><FaBars /></button>
      {mobileMenu ? <button className="agent-backdrop" aria-label="Fechar menu" onClick={() => setMobileMenu(false)} /> : null}
      <aside className={`agent-sidebar ${mobileMenu ? "is-open" : ""}`}>
        <button className="agent-sidebar__close" onClick={() => setMobileMenu(false)} aria-label="Fechar menu"><FaTimes /></button>
        <div className="agent-brand"><img src={logo} alt="Vagafogo" /><div><strong>Agente Vagafogo</strong><span>ATENDIMENTO INTELIGENTE</span></div></div>
        <nav aria-label="Navegação do agente">
          <small>Operação</small>
          {tabs.map((item) => {
            const Icon = item.icon;
            return <button key={item.key} className={tab === item.key ? "is-active" : ""} onClick={() => selectTab(item.key)}><Icon /><span>{item.label}</span>{item.key === "sessions" && modeCounts.human ? <b>{modeCounts.human}</b> : item.key === "leads" && leads.length ? <b>{leads.length}</b> : null}</button>;
          })}
        </nav>
        <div className="agent-sidebar__privacy"><FaShieldAlt /><strong>Histórico temporário</strong><span>Mensagens e marcadores de mídia expiram automaticamente em 7 dias.</span></div>
        <button className="agent-sidebar__back" onClick={() => navigate("/CRM")}><FaArrowLeft /> Voltar ao CRM</button>
      </aside>

      <div className="agent-shell">
        <header className="agent-topbar">
          <div><span>PAINEL OPERACIONAL</span><strong>{titles[tab].title}</strong><p>{titles[tab].subtitle}</p></div>
          <div className="agent-topbar__actions">
            <span className={`agent-live-status ${operational ? "is-online" : ""}`}><i />{statusLoading ? "Verificando" : operational ? "WhatsApp conectado" : status.ready ? "Envios protegidos" : "WhatsApp desconectado"}</span>
            <button className={`agent-sound-toggle ${soundEnabled && soundReady ? "is-on" : ""}`} onClick={() => {
              if (soundEnabled && soundReady) {
                soundEnabledRef.current = false;
                setSoundEnabled(false);
                return;
              }
              soundEnabledRef.current = true;
              setSoundEnabled(true);
              void playHandoffSound(true);
            }} title={soundEnabled && soundReady ? "Silenciar avisos de atendimento humano" : "Ativar som dos avisos de atendimento humano"} aria-label={soundEnabled && soundReady ? "Silenciar avisos" : "Ativar som dos avisos"}>
              {soundEnabled && soundReady ? <FaVolumeUp /> : <FaVolumeMute />}
            </button>
            <button onClick={() => { void loadStatus(); void loadContacts(); }} title="Atualizar"><FaSyncAlt /></button>
            <button onClick={() => void signOut(auth)} title="Sair"><FaSignOutAlt /></button>
          </div>
        </header>

        <main className="agent-main">
          {notice ? <div className="agent-alert is-success"><FaCheckCircle />{notice}</div> : null}
          {error ? <div className="agent-alert is-error"><FaBan />{error}<button onClick={() => setError("")}><FaTimes /></button></div> : null}
          {pendingHandoffs.length ? <div className="agent-handoff-banner" role="status"><FaBell /><span><strong>{pendingHandoffs.length} atendimento{pendingHandoffs.length === 1 ? "" : "s"} aguardando a equipe</strong><small>As conversas destacadas precisam ser assumidas no painel.</small></span><button onClick={() => selectTab("sessions")}>Ver conversas</button>{!soundReady || !soundEnabled ? <button className="agent-handoff-banner__sound" onClick={() => { soundEnabledRef.current = true; setSoundEnabled(true); void playHandoffSound(true); }}><FaVolumeUp /> Ativar som</button> : null}</div> : null}

          {tab === "overview" ? (
            <Overview status={status} contacts={contacts} counts={modeCounts} onOpen={selectTab} />
          ) : tab === "sessions" ? (
            <Sessions
              contacts={contacts}
              loading={contactsLoading}
              selected={selected}
              messages={messages}
              onSelect={async (jid) => {
                setSelectedJid(jid);
                try {
                  const data = await api(`/crm/agente/contatos/${encodeURIComponent(jid)}/mensagens`) as { messages?: Message[] };
                  setMessages(Array.isArray(data.messages) ? data.messages : []);
                } catch (caught) { showError(caught); }
              }}
              onClearSelection={() => { setSelectedJid(null); setMessages([]); }}
              onRefreshMessages={async () => {
                if (!selectedJid) return;
                try {
                  const data = await api(`/crm/agente/contatos/${encodeURIComponent(selectedJid)}/mensagens`) as { messages?: Message[] };
                  setMessages(Array.isArray(data.messages) ? data.messages : []);
                } catch { /* polling visual manual */ }
              }}
              onMode={async (contact, mode, reason = "") => {
                try {
                  await api(`/crm/agente/contatos/${encodeURIComponent(contact.jid)}/modo`, {
                    method: "POST",
                    body: JSON.stringify({ mode, reason, phone: contactPhone(contact), name: contactName(contact) }),
                  });
                  await loadContacts(true);
                  showMessage(mode === "blocked" ? "Contato bloqueado para qualquer envio." : mode === "human" ? "Atendimento assumido." : "Contato devolvido ao bot.");
                } catch (caught) { showError(caught); }
              }}
              onReprocess={async (contact) => {
                try {
                  if (contactMode(contact) !== "bot") {
                    await api(`/crm/agente/contatos/${encodeURIComponent(contact.jid)}/modo`, {
                      method: "POST",
                      body: JSON.stringify({ mode: "bot", phone: contactPhone(contact), name: contactName(contact) }),
                    });
                  }
                  await api(`/crm/agente/contatos/${encodeURIComponent(contact.jid)}/reprocessar`, {
                    method: "POST",
                    body: JSON.stringify({ limit: 2 }),
                  });
                  await loadContacts(true);
                  showMessage("As duas últimas mensagens foram reunidas e encaminhadas ao bot.");
                } catch (caught) { showError(caught); }
              }}
              onBlockNumber={async ({ phone, name, reason }) => {
                const digits = phone.replace(/\D/g, "");
                const jid = `${digits}@s.whatsapp.net`;
                try {
                  await api(`/crm/agente/contatos/${encodeURIComponent(jid)}/modo`, {
                    method: "POST",
                    body: JSON.stringify({ mode: "blocked", reason, phone: digits, name }),
                  });
                  await loadContacts(true);
                  showMessage("Número adicionado à lista de bloqueio.");
                } catch (caught) { showError(caught); }
              }}
              onSend={async (jid, text) => {
                const requestId = typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                  ? `manual-${crypto.randomUUID()}`
                  : `manual-${Date.now()}-${Math.random().toString(36).slice(2)}`;
                const optimisticId = `pending-${requestId}`;
                if (selectedJidRef.current === jid) {
                  setMessages((current) => [...current, { id: optimisticId, from: "agent", text, ts: Date.now() }]);
                }
                try {
                  await api(`/crm/agente/contatos/${encodeURIComponent(jid)}/enviar`, { method: "POST", body: JSON.stringify({ text, requestId }) });
                  const data = await api(`/crm/agente/contatos/${encodeURIComponent(jid)}/mensagens`) as { messages?: Message[] };
                  if (selectedJidRef.current === jid) {
                    setMessages(Array.isArray(data.messages) ? data.messages : []);
                  }
                  await loadContacts(true);
                } catch (caught) {
                  if (selectedJidRef.current === jid) {
                    setMessages((current) => current.filter((message) => message.id !== optimisticId));
                  }
                  showError(caught);
                  throw caught;
                }
              }}
              onCloseSession={async (contact) => {
                try {
                  await api(`/crm/agente/contatos/${encodeURIComponent(contact.jid)}/sessao`, {
                    method: "DELETE",
                    body: JSON.stringify({ phone: contactPhone(contact) }),
                  });
                  setSelectedJid(null);
                  setMessages([]);
                  await loadContacts(true);
                  showMessage("Sessão encerrada, conteúdo descartado e lead finalizado.");
                } catch (caught) { showError(caught); }
              }}
            />
          ) : tab === "internal" ? (
            <InternalAccessPanel onMessage={showMessage} onError={showError} />
          ) : tab === "leads" ? (
            <LeadsPanel leads={leads} loading={leadsLoading} error={leadsError} onMessage={showMessage} onError={showError} />
          ) : tab === "gallery" ? (
            <GalleryPanel onMessage={showMessage} onError={showError} />
          ) : tab === "whatsapp" ? (
            <WhatsappPanel status={status} onReload={() => loadStatus()} onMessage={showMessage} onError={showError} />
          ) : tab === "prompt" ? (
            <PromptPanel onMessage={showMessage} onError={showError} />
          ) : tab === "diagnostics" ? (
            <DiagnosticsPanel onError={showError} />
          ) : (
            <SettingsPanel onMessage={showMessage} onError={showError} />
          )}
        </main>
      </div>
    </div>
  );
}

function Overview({ status, contacts, counts, onOpen }: { status: AgentStatus; contacts: Contact[]; counts: Record<ContactMode, number>; onOpen: (tab: TabKey) => void }) {
  const controlsUnavailable = status.contactControls?.ready === false;
  const cards = [
    { label: "Sessões ativas", value: contacts.filter((item) => item.lastMessageAt).length, tone: "blue", icon: FaComments },
    { label: "Com o bot", value: counts.bot, tone: "green", icon: FaRobot },
    { label: "Atendimento humano", value: counts.human, tone: "orange", icon: FaUser },
    { label: "Contatos bloqueados", value: counts.blocked, tone: "red", icon: FaBan },
  ];
  return <>
    <section className="agent-metrics">{cards.map((card) => { const Icon = card.icon; return <article key={card.label} className={`tone-${card.tone}`}><span><Icon /></span><div><small>{card.label}</small><strong>{card.value}</strong></div></article>; })}</section>
    <section className="agent-overview-grid">
      <article className="agent-card agent-connection-card">
        <div className="agent-card__title"><span><FaWhatsapp /></span><div><h2>Canal de atendimento</h2><p>Esta sessão atende clientes e confirma reservas iniciadas pelo Agente. Campanhas usam outra sessão no Admin.</p></div></div>
        <div className={`agent-connection-state ${status.ready && !controlsUnavailable ? "is-online" : ""}`}><i /><div><strong>{status.ready ? controlsUnavailable ? "Conectado, com envios protegidos" : "WhatsApp conectado" : "WhatsApp desconectado"}</strong><span>{controlsUnavailable ? status.contactControls?.lastError || "Lista de bloqueios indisponível" : status.connectedNumber ? `Número: +${status.connectedNumber}` : status.lastError || "Conecte pelo QR Code para iniciar."}</span></div></div>
        <dl><div><dt>Último evento</dt><dd>{dateTimeLabel(status.lastMessageAt)}</dd></div><div><dt>Versão do gateway</dt><dd>{status.build || "—"}</dd></div></dl>
        <button onClick={() => onOpen("whatsapp")}>{status.ready ? "Gerenciar conexão" : "Conectar agora"}<FaArrowLeft /></button>
      </article>
      <article className="agent-card agent-privacy-card">
        <div className="agent-card__title"><span><FaShieldAlt /></span><div><h2>Privacidade das conversas</h2><p>Histórico temporário do site e do WhatsApp.</p></div></div>
        <ul><li><FaCheckCircle /><span><strong>Retenção temporária</strong>Mensagens de texto e marcadores de mídia ficam disponíveis por até 7 dias.</span></li><li><FaCheckCircle /><span><strong>Expiração automática</strong>Mensagens antigas são removidas mesmo em conversas ainda ativas.</span></li><li><FaCheckCircle /><span><strong>Sem arquivo de mídia</strong>Áudios e imagens não são copiados para o banco.</span></li></ul>
      </article>
      <article className="agent-card agent-next-card">
        <div className="agent-card__title"><span><FaQrcode /></span><div><h2>Fluxo de reserva</h2><p>Integração preparada para homologação.</p></div></div>
        <ol><li className="is-current"><b>1</b><span><strong>Consulta real</strong>Experiências, horários e vagas</span></li><li className="is-current"><b>2</b><span><strong>Pagamento seguro</strong>PIX no WhatsApp ou cartão no site</span></li><li className="is-current"><b>3</b><span><strong>Confirmação</strong>Status atualizado pelo sistema Vagafogo</span></li><li className="is-current"><b>4</b><span><strong>Lead final</strong>Registro estruturado sem conversa</span></li></ol>
        <button onClick={() => onOpen("diagnostics")}>Ver diagnóstico<FaArrowLeft /></button>
      </article>
    </section>
  </>;
}

const internalPermissionGroups: Array<{ title: string; options: Array<{ key: InternalPermissionKey; title: string; description: string }> }> = [
  { title: "Reservas", options: [
    { key: "consultarReservasConfirmadas", title: "Reservas confirmadas", description: "Totais e listas de reservas com pagamento confirmado." },
    { key: "consultarReservasPendentes", title: "Reservas pendentes", description: "Inclui cobranças pendentes e outros status ainda não confirmados." },
    { key: "consultarReservasCanceladas", title: "Reservas canceladas", description: "Inclui reservas canceladas ou recusadas." },
  ] },
  { title: "Disponibilidade", options: [
    { key: "consultarDisponibilidade", title: "Consultar vagas", description: "Capacidade, ocupação e vagas restantes por experiência e horário." },
    { key: "alterarDia", title: "Abrir ou fechar dia", description: "Controla todas as novas reservas de uma data." },
    { key: "alterarExperiencia", title: "Abrir ou fechar experiência", description: "Controla uma experiência específica em uma data." },
    { key: "alterarHorario", title: "Abrir ou fechar horário", description: "Controla um horário específico de uma experiência." },
    { key: "ajustarVagasExtras", title: "Ajustar vagas extras", description: "Adiciona ou remove capacidade extra por experiência e horário." },
  ] },
  { title: "Dados sensíveis", options: [
    { key: "verDadosPessoais", title: "Ver dados pessoais", description: "Inclui nome e telefone dos clientes nas listas solicitadas." },
    { key: "verFinanceiro", title: "Ver dados financeiros", description: "Inclui valores confirmados e valores individuais das reservas." },
  ] },
];

const defaultInternalPermissions = (): InternalPermissions => ({
  consultarReservasConfirmadas: true,
  consultarReservasPendentes: false,
  consultarReservasCanceladas: false,
  consultarDisponibilidade: true,
  alterarDia: false,
  alterarExperiencia: false,
  alterarHorario: false,
  ajustarVagasExtras: false,
  verDadosPessoais: false,
  verFinanceiro: false,
});

function InternalAccessPanel({ onMessage, onError }: { onMessage: (text: string) => void; onError: (error: unknown) => void }) {
  const [operators, setOperators] = useState<InternalOperator[]>([]);
  const [auditEntries, setAuditEntries] = useState<InternalAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [newPermissions, setNewPermissions] = useState<InternalPermissions>(defaultInternalPermissions);
  const [selectedOperatorId, setSelectedOperatorId] = useState("");
  const [testInput, setTestInput] = useState("");
  const [testing, setTesting] = useState(false);
  const [testSessionId, setTestSessionId] = useState(() => `interno-${Date.now()}`);
  const [testHistory, setTestHistory] = useState<Array<{ role: "user" | "assistant"; text: string }>>([]);

  const loadOperators = useCallback(async () => {
    setLoading(true);
    try {
      const [data, audit] = await Promise.all([
        api("/crm/agente/operadores") as Promise<{ operadores?: InternalOperator[] }>,
        api("/crm/agente/operadores-auditoria?limite=30") as Promise<{ operacoes?: InternalAuditEntry[] }>,
      ]);
      const next = Array.isArray(data.operadores) ? data.operadores : [];
      setOperators(next);
      setAuditEntries(Array.isArray(audit.operacoes) ? audit.operacoes : []);
      setSelectedOperatorId((current) => next.some((item) => item.id === current)
        ? current
        : next.find((item) => item.ativo)?.id || next[0]?.id || "");
    } catch (caught) {
      onError(caught);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { void loadOperators(); }, [loadOperators]);

  const createOperator = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving("new");
    try {
      const data = await api("/crm/agente/operadores", {
        method: "POST",
        body: JSON.stringify({ nome: name.trim(), telefone: phone, ativo: true, permissoes: newPermissions }),
      }) as { operador: InternalOperator };
      setName("");
      setPhone("");
      setNewPermissions(defaultInternalPermissions());
      await loadOperators();
      setSelectedOperatorId(data.operador.id);
      onMessage("Acesso interno autorizado. Esse número não será tratado como cliente nem gerará lead.");
    } catch (caught) {
      onError(caught);
    } finally {
      setSaving("");
    }
  };

  const patchOperator = (id: string, patch: Partial<InternalOperator>) => {
    setOperators((current) => current.map((item) => item.id === id ? { ...item, ...patch } : item));
  };

  const patchPermission = (id: string, key: InternalPermissionKey, checked: boolean) => {
    setOperators((current) => current.map((item) => item.id === id
      ? { ...item, permissoes: { ...item.permissoes, [key]: checked } }
      : item));
  };

  const saveOperator = async (operator: InternalOperator) => {
    if (saving) return;
    setSaving(operator.id);
    try {
      await api(`/crm/agente/operadores/${encodeURIComponent(operator.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ nome: operator.nome, ativo: operator.ativo, permissoes: operator.permissoes }),
      });
      await loadOperators();
      onMessage("Permissões do acesso interno atualizadas.");
    } catch (caught) {
      onError(caught);
    } finally {
      setSaving("");
    }
  };

  const deleteOperator = async (operator: InternalOperator) => {
    if (!window.confirm(`Remover o acesso interno de ${operator.nome}? O número voltará a ser atendido como cliente.`)) return;
    setSaving(operator.id);
    try {
      await api(`/crm/agente/operadores/${encodeURIComponent(operator.id)}`, { method: "DELETE" });
      await loadOperators();
      onMessage("Acesso interno removido.");
    } catch (caught) {
      onError(caught);
    } finally {
      setSaving("");
    }
  };

  const resetTest = () => {
    setTestHistory([]);
    setTestInput("");
    setTestSessionId(`interno-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  };

  const runTest = async (event: FormEvent) => {
    event.preventDefault();
    const operator = operators.find((item) => item.id === selectedOperatorId);
    const question = testInput.trim();
    if (!operator || !question || testing) return;
    setTesting(true);
    setTestInput("");
    setTestHistory((current) => [...current, { role: "user", text: question }]);
    try {
      const data = await api("/crm/agente/testar-interno", {
        method: "POST",
        body: JSON.stringify({ telefone: operator.telefone, pergunta: question, session_id: testSessionId }),
      }) as { resposta?: string; session_id?: string };
      if (data.session_id) setTestSessionId(data.session_id);
      setTestHistory((current) => [...current, { role: "assistant", text: data.resposta || "Sem resposta." }]);
    } catch (caught) {
      onError(caught);
    } finally {
      setTesting(false);
    }
  };

  const selectedOperator = operators.find((item) => item.id === selectedOperatorId);

  return <section className="agent-internal-access">
    <div className="agent-internal-intro">
      <article className="agent-card">
        <div className="agent-card__title"><span><FaShieldAlt /></span><div><h2>O que a equipe pode fazer pelo bot</h2><p>O número é validado em cada mensagem pela sessão real do WhatsApp.</p></div></div>
        <ul className="agent-capability-list">
          <li><FaCheckCircle /><span><strong>Consultar movimento</strong>Reservas de hoje ou qualquer data, separadas em confirmadas, pendentes e canceladas.</span></li>
          <li><FaCheckCircle /><span><strong>Obter listas operacionais</strong>Horários, experiências e participantes; nomes e telefones somente com permissão.</span></li>
          <li><FaCheckCircle /><span><strong>Conferir ocupação</strong>Capacidade, pessoas já confirmadas e vagas restantes por experiência e horário.</span></li>
          <li><FaCheckCircle /><span><strong>Controlar disponibilidade</strong>Fechar ou reabrir dia, experiência ou horário e ajustar vagas extras.</span></li>
          <li><FaCheckCircle /><span><strong>Proteger alterações</strong>O bot mostra o impacto e exige uma confirmação posterior; toda mudança fica auditada.</span></li>
        </ul>
        <p className="agent-internal-warning"><FaBan /> Operadores internos nunca entram no fluxo de reserva do cliente, não geram lead e não recebem cobrança.</p>
      </article>

      <article className="agent-card agent-internal-create">
        <div className="agent-card__title"><span><FaUser /></span><div><h2>Autorizar número</h2><p>Use apenas números pessoais da equipe que já estejam protegidos no aparelho.</p></div></div>
        <form onSubmit={createOperator}>
          <label>Nome do operador<input value={name} onChange={(event) => setName(event.target.value)} maxLength={120} required placeholder="Ex.: Gerência" /></label>
          <label>WhatsApp<input value={phone} onChange={(event) => setPhone(formatPhone(event.target.value))} inputMode="tel" required placeholder="+55 (62) 99999-9999" /></label>
          <fieldset><legend>Permissões iniciais</legend><div className="agent-internal-permission-groups">{internalPermissionGroups.map((group) => <section key={group.title}><h3>{group.title}</h3>{group.options.map((permission) => <label key={permission.key} className="agent-internal-permission"><input type="checkbox" checked={newPermissions[permission.key]} onChange={(event) => setNewPermissions((current) => ({ ...current, [permission.key]: event.target.checked }))} /><span><strong>{permission.title}</strong><small>{permission.description}</small></span></label>)}</section>)}</div></fieldset>
          <button className="agent-primary" disabled={saving === "new"}>{saving === "new" ? "Autorizando..." : "Autorizar acesso"}</button>
        </form>
      </article>
    </div>

    <article className="agent-card agent-internal-operators">
      <div className="agent-card__title"><span><FaUser /></span><div><h2>Números autorizados</h2><p>Desative temporariamente ou ajuste exatamente o que cada pessoa pode consultar e alterar.</p></div></div>
      {loading ? <p className="agent-empty">Carregando acessos...</p> : operators.length === 0 ? <p className="agent-empty">Nenhum número interno autorizado.</p> : <div className="agent-internal-operator-list">{operators.map((operator) => <article key={operator.id} className={!operator.ativo ? "is-inactive" : ""}>
        <header><div><input value={operator.nome} onChange={(event) => patchOperator(operator.id, { nome: event.target.value })} maxLength={120} /><span>{formatPhone(operator.telefone)}</span></div><label className="agent-toggle"><input type="checkbox" checked={operator.ativo} onChange={(event) => patchOperator(operator.id, { ativo: event.target.checked })} /><span /><strong>{operator.ativo ? "Ativo" : "Desativado"}</strong></label></header>
        <div className="agent-internal-permission-groups agent-internal-permission-groups--operator">{internalPermissionGroups.map((group) => <section key={group.title}><h3>{group.title}</h3><div className="agent-internal-permissions">{group.options.map((permission) => <label key={permission.key}><input type="checkbox" checked={operator.permissoes[permission.key]} onChange={(event) => patchPermission(operator.id, permission.key, event.target.checked)} /><span><strong>{permission.title}</strong><small>{permission.description}</small></span></label>)}</div></section>)}</div>
        <footer><small>{operator.atualizadoEm ? `Atualizado em ${dateTimeLabel(operator.atualizadoEm)}` : "Novo acesso"}{operator.atualizadoPor ? ` por ${operator.atualizadoPor}` : ""}</small><button className="agent-link is-danger" onClick={() => void deleteOperator(operator)} disabled={saving === operator.id}><FaTrash /> Remover</button><button className="agent-primary" onClick={() => void saveOperator(operator)} disabled={saving === operator.id}><FaSave /> Salvar</button></footer>
      </article>)}</div>}
    </article>

    <article className="agent-card agent-internal-audit">
      <div className="agent-card__title"><span><FaShieldAlt /></span><div><h2>Auditoria de alterações</h2><p>Registro de quem alterou a disponibilidade, o que foi feito e quando.</p></div></div>
      {auditEntries.length === 0 ? <p className="agent-empty">Nenhuma alteração interna realizada.</p> : <div className="agent-internal-audit-list">{auditEntries.map((entry) => <div key={entry.id}><span><FaCheckCircle /></span><div><strong>{entry.resumo || entry.acao}</strong><small>{entry.operadorNome} · {formatPhone(entry.operadorTelefone)} · {dateTimeLabel(entry.criadoEm)}</small></div></div>)}</div>}
    </article>

    <article className="agent-card agent-internal-test">
      <div className="agent-card__title"><span><FaComments /></span><div><h2>Teste privado do modo interno</h2><p>As consultas usam dados reais. Alterações são apenas simuladas e nunca modificam disponibilidade nesta tela.</p></div></div>
      <div className="agent-internal-test-toolbar"><label>Testar como<select value={selectedOperatorId} onChange={(event) => { setSelectedOperatorId(event.target.value); resetTest(); }}><option value="">Selecione um operador</option>{operators.filter((item) => item.ativo).map((operator) => <option key={operator.id} value={operator.id}>{operator.nome} — {formatPhone(operator.telefone)}</option>)}</select></label><button className="agent-link" onClick={resetTest}>Nova simulação</button></div>
      <div className="agent-test-history">{testHistory.length === 0 ? <p>{selectedOperator ? "Experimente: “Quantas reservas confirmadas temos hoje?” ou “Feche o brunch das 11h do dia 21”." : "Autorize e selecione um operador para testar."}</p> : testHistory.map((message, index) => <div key={`${message.role}-${index}`} className={message.role === "user" ? "user" : ""}>{message.text}</div>)}</div>
      <form className="agent-test-input" onSubmit={runTest}><input value={testInput} onChange={(event) => setTestInput(event.target.value)} disabled={!selectedOperator || testing} placeholder="Faça uma consulta ou simule uma alteração..." /><button type="submit" disabled={!selectedOperator || testing || !testInput.trim()} aria-label="Enviar teste"><FaPaperPlane /></button></form>
    </article>
  </section>;
}

const readableLeadValue = (value: string) => value
  .replace(/_/g, " ")
  .replace(/\b\w/g, (letter) => letter.toUpperCase());

function LeadsPanel({ leads, loading, error, onMessage, onError }: { leads: AgentLead[]; loading: boolean; error: string; onMessage: (message: string) => void; onError: (error: unknown) => void }) {
  const [search, setSearch] = useState("");
  const [outcome, setOutcome] = useState("all");
  const [origin, setOrigin] = useState("all");
  const [recordState, setRecordState] = useState("all");
  const [editing, setEditing] = useState<AgentLead | null>(null);
  const [saving, setSaving] = useState(false);
  const [resendingConfirmation, setResendingConfirmation] = useState<string | null>(null);
  const outcomes = useMemo(() => Array.from(new Set(leads.map((lead) => lead.outcome))).sort(), [leads]);
  const filtered = useMemo(() => leads.filter((lead) => {
    if (outcome !== "all" && lead.outcome !== outcome) return false;
    if (origin === "real" && lead.isTest) return false;
    if (origin === "test" && !lead.isTest) return false;
    if ((origin === "site" || origin === "whatsapp") && (lead.isTest || !lead.channels.includes(origin))) return false;
    if (recordState !== "all" && lead.recordState !== recordState) return false;
    const haystack = `${lead.name || ""} ${lead.phone} ${lead.activities.join(" ")} ${lead.summary || ""} ${lead.reservationId || ""}`.toLowerCase();
    return haystack.includes(search.trim().toLowerCase());
  }), [leads, origin, outcome, recordState, search]);
  const confirmed = leads.filter((lead) => lead.outcome === "reserva_confirmada" || Boolean(lead.reservationId)).length;
  const inProgress = leads.filter((lead) => !lead.isFinalized).length;
  const finalized = leads.filter((lead) => lead.isFinalized).length;
  const testCount = leads.filter((lead) => lead.isTest).length;

  const saveLead = async () => {
    if (!editing) return;
    setSaving(true);
    try {
      await api(`/crm/agente/leads/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          nome: editing.name || "",
          etapa: editing.stage,
          resultado: editing.outcome,
          motivo: editing.reason || "",
          proximaAcao: editing.nextAction || "",
          marketingOptIn: editing.marketingOptIn,
        }),
      });
      setEditing(null);
      onMessage("Lead atualizado.");
    } catch (caught) {
      onError(caught);
    } finally {
      setSaving(false);
    }
  };

  const deleteLead = async (lead: AgentLead) => {
    if (!window.confirm(`Excluir definitivamente o lead de ${lead.name || formatPhone(lead.phone) || "contato sem nome"}?`)) return;
    try {
      await api(`/crm/agente/leads/${encodeURIComponent(lead.id)}`, { method: "DELETE" });
      if (editing?.id === lead.id) setEditing(null);
      onMessage("Lead excluído.");
    } catch (caught) {
      onError(caught);
    }
  };

  const resendConfirmation = async (lead: AgentLead) => {
    if (!lead.reservationId || resendingConfirmation) return;
    setResendingConfirmation(lead.id);
    try {
      await api(`/crm/agente/reservas/${encodeURIComponent(lead.reservationId)}/reenviar-confirmacao`, { method: "POST" });
      onMessage("Confirmação da reserva reenviada pelo WhatsApp do agente.");
    } catch (caught) {
      onError(caught);
    } finally {
      setResendingConfirmation(null);
    }
  };

  return <section className="agent-leads">
    <div className="agent-lead-metrics">
      <article><small>Leads estruturados</small><strong>{leads.length}</strong><span>{testCount} de teste</span></article>
      <article><small>Em acompanhamento</small><strong>{inProgress}</strong><span>Atualizados durante a conversa</span></article>
      <article><small>Finalizados</small><strong>{finalized}</strong><span>Resolvidos, convertidos ou suspensos após uma retomada</span></article>
      <article><small>Reservas vinculadas</small><strong>{confirmed}</strong><span>Conversão identificada</span></article>
    </div>
    <article className="agent-card agent-leads-card">
      <div className="agent-card__title"><span><FaChartLine /></span><div><h2>Dados interpretados pelo agente</h2><p>O mesmo lead aparece no primeiro interesse, recebe novos dados durante a conversa e mostra quando foi finalizado.</p></div></div>
      <div className="agent-lead-filters">
        <label><FaSearch /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar nome, telefone, interesse ou reserva" /></label>
        <select value={recordState} onChange={(event) => setRecordState(event.target.value)}><option value="all">Todos os acompanhamentos</option><option value="em_atendimento">Em atendimento</option><option value="aguardando_pagamento">Aguardando pagamento</option><option value="finalizado">Finalizados</option></select>
        <select value={outcome} onChange={(event) => setOutcome(event.target.value)}><option value="all">Todos os resultados</option>{outcomes.map((item) => <option key={item} value={item}>{readableLeadValue(item)}</option>)}</select>
        <select value={origin} onChange={(event) => setOrigin(event.target.value)}><option value="all">Todos os canais</option><option value="site">Chat do site</option><option value="whatsapp">WhatsApp</option><option value="real">Somente reais</option><option value="test">Somente testes</option></select>
      </div>
      {loading ? <p className="agent-empty">Carregando leads estruturados…</p> : error ? <div className="agent-lead-error"><FaBan />{error}</div> : filtered.length === 0 ? <p className="agent-empty">Nenhum lead encontrado com esses filtros.</p> : <div className="agent-lead-list">{filtered.map((lead) => <article key={lead.id}>
        <header><span className="agent-avatar">{(lead.name || lead.phone || "L").charAt(0).toUpperCase()}</span><div><strong>{lead.name || "Nome ainda não coletado"}</strong><small>{lead.phone ? formatPhone(lead.phone) : "WhatsApp ainda não informado"}</small></div><div className="agent-lead-badges">{lead.channels.includes("site") ? <em>Site</em> : null}{lead.channels.includes("whatsapp") ? <em>WhatsApp</em> : null}{lead.isTest ? <em className="is-test">TESTE</em> : null}{lead.cycle > 1 ? <em>Ciclo {lead.cycle}</em> : null}{lead.followupAttempts > 0 && !lead.isFinalized ? <em>Retomada {lead.followupAttempts}/2</em> : null}<em className={`is-record-${lead.recordState}`}>{lead.recordState === "finalizado" ? "Finalizado" : lead.recordState === "aguardando_pagamento" ? "Aguardando pagamento" : "Em atendimento"}</em><em className={lead.reservationId ? "is-converted" : ""}>{readableLeadValue(lead.outcome)}</em></div></header>
        <div className="agent-lead-data"><span><small>Etapa</small><strong>{readableLeadValue(lead.stage)}</strong></span><span><small>Interesse</small><strong>{lead.activities.length ? lead.activities.join(" + ") : "Não informado"}</strong></span><span><small>Data desejada</small><strong>{lead.desiredDate || "Não informada"}</strong></span><span><small>Participantes</small><strong>{lead.participants ?? "—"}</strong></span><span><small>Valor estimado</small><strong>{lead.estimatedValue == null ? "—" : new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(lead.estimatedValue)}</strong></span><span><small>Última atualização</small><strong>{dateTimeLabel(lead.updatedAt)}</strong></span><span><small>{lead.isFinalized ? "Finalização" : "Retomadas automáticas"}</small><strong>{lead.isFinalized ? dateTimeLabel(lead.finalizedAt) : `${lead.followupAttempts} de 2 realizadas`}</strong></span></div>
        {lead.summary ? <p>{lead.summary}</p> : null}
        <footer><span className={lead.marketingOptIn ? "is-allowed" : ""}>{lead.marketingOptIn ? "Opt-in confirmado" : "Sem opt-in"}</span>{lead.paymentMethod ? <span>Pagamento: {readableLeadValue(lead.paymentMethod)}</span> : null}{lead.reservationId ? <span>Reserva: {lead.reservationId}</span> : lead.nextAction ? <span>Próxima ação: {lead.nextAction}</span> : null}{lead.reservationId ? <button className="agent-link" disabled={resendingConfirmation === lead.id} onClick={() => void resendConfirmation(lead)}><FaPaperPlane /> {resendingConfirmation === lead.id ? "Reenviando…" : "Reenviar confirmação"}</button> : null}<button className="agent-link" onClick={() => setEditing({ ...lead })}><FaEdit /> Gerenciar</button><button className="agent-link is-danger" onClick={() => void deleteLead(lead)}><FaTrash /> Excluir</button></footer>
      </article>)}</div>}
    </article>
    {editing ? <div className="agent-modal-backdrop" onClick={() => !saving && setEditing(null)}><article className="agent-modal agent-lead-editor" onClick={(event) => event.stopPropagation()}><header><div><small>GERENCIAR LEAD</small><h2>{editing.name || formatPhone(editing.phone)}</h2>{editing.isTest ? <span className="agent-test-badge">Lead de teste</span> : null}</div><button onClick={() => setEditing(null)} disabled={saving} aria-label="Fechar"><FaTimes /></button></header><div className="agent-lead-editor__grid"><label>Nome<input value={editing.name || ""} onChange={(event) => setEditing({ ...editing, name: event.target.value })} /></label><label>Etapa<select value={editing.stage} onChange={(event) => setEditing({ ...editing, stage: event.target.value })}>{["contato_iniciado", "interesse_identificado", "cotacao", "dados_em_coleta", "aguardando_confirmacao", "pagamento_pendente", "concluida", "atendimento_humano", "atendimento_concluido", "encerrado_sem_reserva"].map((item) => <option key={item} value={item}>{readableLeadValue(item)}</option>)}</select></label><label>Resultado<select value={editing.outcome} onChange={(event) => setEditing({ ...editing, outcome: event.target.value })}>{["em_andamento", "aguardando_cliente", "pagamento_pendente", "reserva_confirmada", "duvida_resolvida", "nao_convertido", "atendimento_humano"].map((item) => <option key={item} value={item}>{readableLeadValue(item)}</option>)}</select></label><label>Motivo<input value={editing.reason || ""} onChange={(event) => setEditing({ ...editing, reason: event.target.value })} /></label><label className="is-wide">Próxima ação<input value={editing.nextAction || ""} onChange={(event) => setEditing({ ...editing, nextAction: event.target.value })} /></label><label className="agent-check is-wide"><input type="checkbox" checked={editing.marketingOptIn} onChange={(event) => setEditing({ ...editing, marketingOptIn: event.target.checked })} /> Opt-in de marketing confirmado</label></div><footer><button className="agent-link" onClick={() => setEditing(null)} disabled={saving}>Cancelar</button><button className="agent-primary" onClick={() => void saveLead()} disabled={saving}><FaSave />{saving ? "Salvando…" : "Salvar alterações"}</button></footer></article></div> : null}
  </section>;
}

type SessionsProps = {
  contacts: Contact[];
  loading: boolean;
  selected: Contact | null;
  messages: Message[];
  onSelect: (jid: string) => void;
  onClearSelection: () => void;
  onRefreshMessages: () => void;
  onMode: (contact: Contact, mode: ContactMode, reason?: string) => void;
  onReprocess: (contact: Contact) => void;
  onBlockNumber: (data: { phone: string; name: string; reason: string }) => void;
  onSend: (jid: string, text: string) => Promise<void>;
  onCloseSession: (contact: Contact) => void;
};

function Sessions(props: SessionsProps) {
  const [search, setSearch] = useState("");
  const [channel, setChannel] = useState<"all" | "whatsapp" | "site">("all");
  const [showBlockForm, setShowBlockForm] = useState(false);
  const [phone, setPhone] = useState(() => formatPhone("55"));
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);
  const threadRef = useRef<HTMLDivElement>(null);
  const sendLockRef = useRef(false);
  const stickToBottomRef = useRef(true);

  useEffect(() => {
    if (!props.selected) return;
    const timer = window.setInterval(props.onRefreshMessages, 3_000);
    return () => window.clearInterval(timer);
  }, [props.selected, props.onRefreshMessages]);

  useEffect(() => {
    stickToBottomRef.current = true;
    const frame = window.requestAnimationFrame(() => {
      if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [props.selected?.jid]);

  const lastMessageId = props.messages.at(-1)?.id;
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const frame = window.requestAnimationFrame(() => {
      if (threadRef.current) threadRef.current.scrollTop = threadRef.current.scrollHeight;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [lastMessageId, props.messages.length]);

  const filtered = props.contacts.filter((item) => {
    const haystack = `${contactName(item)} ${contactPhone(item)} ${item.lastMessage || ""}`.toLowerCase();
    return (channel === "all" || contactChannel(item) === channel) && haystack.includes(search.trim().toLowerCase());
  }).sort((a, b) => Number(isPendingHandoff(b)) - Number(isPendingHandoff(a)) || Number(b.lastMessageAt ?? 0) - Number(a.lastMessageAt ?? 0));

  const submitBlock = (event: FormEvent) => {
    event.preventDefault();
    if (phone.replace(/\D/g, "").length < 10) return;
    props.onBlockNumber({ phone, name, reason });
    setShowBlockForm(false);
    setPhone(formatPhone("55")); setName(""); setReason("");
  };

  const send = async () => {
    const text = reply.trim();
    if (!props.selected || !text || sendLockRef.current) return;
    sendLockRef.current = true;
    stickToBottomRef.current = true;
    setReply("");
    setSending(true);
    try {
      await props.onSend(props.selected.jid, text);
    } catch {
      setReply((current) => current || text);
    } finally {
      sendLockRef.current = false;
      setSending(false);
    }
  };

  return <section className="agent-sessions">
    <aside className={`agent-contact-list ${props.selected ? "has-selection" : ""}`}>
      <div className="agent-contact-tools"><label><FaSearch /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome ou telefone" /></label><div className="agent-channel-filter"><button className={channel === "all" ? "is-active" : ""} onClick={() => setChannel("all")}>Todos</button><button className={channel === "whatsapp" ? "is-active" : ""} onClick={() => setChannel("whatsapp")}><FaWhatsapp /> WhatsApp</button><button className={channel === "site" ? "is-active" : ""} onClick={() => setChannel("site")}><FaComments /> Site</button></div><button onClick={() => setShowBlockForm((value) => !value)}><FaBan /> Bloquear número</button></div>
      {showBlockForm ? <form className="agent-block-form" onSubmit={submitBlock}><strong>Novo bloqueio</strong><input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(formatPhone(event.target.value))} placeholder="+55 (62) 99999-9999" /><input value={name} onChange={(event) => setName(event.target.value)} placeholder="Nome opcional" /><input value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Motivo opcional" /><div><button type="button" onClick={() => setShowBlockForm(false)}>Cancelar</button><button type="submit">Bloquear</button></div></form> : null}
      <div className="agent-contact-scroll">
        {props.loading ? <p className="agent-empty">Carregando contatos…</p> : filtered.length === 0 ? <p className="agent-empty">Nenhum contato ativo ou bloqueado.</p> : filtered.map((item) => {
          const mode = contactMode(item);
          return <button key={item.jid} className={[props.selected?.jid === item.jid ? "is-active" : "", isPendingHandoff(item) ? "is-handoff-pending" : ""].filter(Boolean).join(" ")} onClick={() => props.onSelect(item.jid)}><span className="agent-avatar">{contactName(item).charAt(0).toUpperCase()}</span><span className="agent-contact-copy"><strong>{contactName(item)}</strong>{contactChannel(item) === "site" ? <small>{formatPhone(contactPhone(item)) || "WhatsApp pendente"}</small> : null}<small>{item.lastMessage || item.blockReason || formatPhone(contactPhone(item))}</small><span className="agent-contact-chips"><em className={`channel-${contactChannel(item)}`}>{contactChannel(item) === "site" ? "Site" : "WhatsApp"}</em><em className={isPendingHandoff(item) ? "mode-pending" : `mode-${mode}`}>{isPendingHandoff(item) ? "Aguardando equipe" : mode === "bot" ? "Bot" : mode === "human" ? "Humano" : "Bloqueado"}</em></span></span><time>{timeLabel(item.lastMessageAt)}</time>{item.unread ? <b>{item.unread}</b> : null}</button>;
        })}
      </div>
    </aside>
    <div className={`agent-thread ${props.selected ? "has-selection" : ""}`}>
      {!props.selected ? <div className="agent-thread-empty"><FaComments /><strong>Selecione um atendimento</strong><span>As mensagens aparecem somente enquanto a sessão estiver ativa.</span></div> : <>
        <header><button className="agent-thread-back" onClick={props.onClearSelection}><FaArrowLeft /></button><span className="agent-avatar">{contactName(props.selected).charAt(0).toUpperCase()}</span><div><strong>{contactName(props.selected)}</strong><small>{contactChannel(props.selected) === "site" ? "Chat do site" : "WhatsApp"} · {formatPhone(contactPhone(props.selected))}</small></div><div className="agent-thread-actions">
          {contactChannel(props.selected) === "site" && contactPhone(props.selected) ? <a href={`https://wa.me/${phoneDigits(contactPhone(props.selected))}`} target="_blank" rel="noopener noreferrer" title="Abrir este contato no WhatsApp" aria-label="Abrir este contato no WhatsApp"><FaWhatsapp /> WhatsApp</a> : null}
          {contactChannel(props.selected) === "whatsapp" && props.selected.lastFrom === "client" && contactMode(props.selected) === "bot" ? <button className="is-bot" title="Reunir as duas últimas mensagens sem resposta e pedir uma única resposta ao bot" onClick={() => props.onReprocess(props.selected!)}><FaSyncAlt /> Responder últimas</button> : null}
          {contactMode(props.selected) === "blocked" ? <button className="is-bot" onClick={() => props.onMode(props.selected!, "bot")}><FaRobot /> Desbloquear e devolver ao bot</button> : <>
            {isPendingHandoff(props.selected) ? <button className="is-human" onClick={() => props.onMode(props.selected!, "human")}><FaUser /> Assumir</button> : contactMode(props.selected) === "human" ? <button className="is-bot" onClick={() => props.onMode(props.selected!, "bot")}><FaRobot /> Devolver ao bot</button> : <button className="is-human" onClick={() => props.onMode(props.selected!, "human")}><FaUser /> Assumir</button>}
            <button className="is-block" onClick={() => props.onMode(props.selected!, "blocked", "Bloqueado pelo painel do agente")}><FaBan /> Bloquear</button>
          </>}
          <button className="is-close" title="Encerrar sessão e finalizar lead" onClick={() => props.onCloseSession(props.selected!)}><FaTrash /></button>
        </div></header>
        {isPendingHandoff(props.selected) ? <div className="agent-pending-banner"><FaBell /><span>Cliente aguardando atendimento humano. Clique em <strong>Assumir</strong> para responder.</span></div> : null}
        {contactMode(props.selected) === "blocked" ? <div className="agent-blocked-banner"><FaBan /><span><strong>Contato bloqueado</strong>O bot e os envios manuais não mandarão mensagens para este número.</span></div> : null}
        {contactChannel(props.selected) === "site" && props.selected.followupStatus ? <div className="agent-site-followup-banner"><FaClock /><span><strong>Retomada pelo WhatsApp</strong>{siteFollowupLabel(props.selected)}{siteFollowupErrorLabel(props.selected.bookingFollowup?.lastError)}</span></div> : null}
        <div className="agent-thread-scroll" ref={threadRef} onScroll={(event) => {
          const element = event.currentTarget;
          stickToBottomRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 72;
        }}>{props.messages.length === 0 ? <p className="agent-empty">Sem mensagens na memória desta instância.</p> : props.messages.map((message) => <div key={message.id} className={`agent-bubble-row from-${message.from}`}><div><small>{message.from === "client" ? contactName(props.selected) : message.from === "agent" ? "Atendente" : "Bot"}</small><p>{message.text}</p>{["gallery", "image"].includes(message.mediaType || "") && <small><FaImage /> Foto enviada no chat</small>}{message.mediaType === "pix" && <small>QR Code PIX enviado no chat</small>}<time>{timeLabel(message.ts)}</time></div></div>)}</div>
        <footer>{contactMode(props.selected) !== "human" || isPendingHandoff(props.selected) ? <p>{contactMode(props.selected) === "blocked" ? "Desbloqueie o contato antes de enviar." : "Assuma o atendimento para responder manualmente."}</p> : <><input value={reply} onChange={(event) => setReply(event.target.value)} onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (!event.repeat) void send();
        }} placeholder="Responder como atendente…" /><button onClick={() => void send()} disabled={sending || !reply.trim()}><FaPaperPlane /></button></>}</footer>
      </>}
    </div>
  </section>;
}

const galleryCategoryLabels: Record<GalleryCategory, string> = {
  brunch: "Brunch",
  trilha: "Trilha",
  espacos: "Espaços e natureza",
  combo: "Combo Brunch + Trilha",
  educacao_ambiental: "Educação ambiental",
};

function GalleryPanel({ onMessage, onError }: { onMessage: (text: string) => void; onError: (error: unknown) => void }) {
  const [photos, setPhotos] = useState<GalleryPhoto[]>([]);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState<GalleryCategory>("espacos");
  const [title, setTitle] = useState("");
  const [caption, setCaption] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await api("/crm/agente/galeria") as { fotos?: GalleryPhoto[] };
      setPhotos(Array.isArray(data.fotos) ? data.fotos : []);
    } catch (caught) {
      onError(caught);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const upload = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || !title.trim()) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      onError(new Error("Use uma imagem JPG, PNG ou WebP."));
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      onError(new Error("A imagem deve ter no máximo 5 MB."));
      return;
    }
    setUploading(true);
    try {
      await api("/crm/agente/galeria", {
        method: "POST",
        headers: {
          "Content-Type": file.type,
          "X-File-Name": encodeURIComponent(file.name),
          "X-Gallery-Category": encodeURIComponent(category),
          "X-Gallery-Title": encodeURIComponent(title.trim()),
          "X-Gallery-Caption": encodeURIComponent(caption.trim()),
        },
        body: file,
      });
      setFile(null);
      setTitle("");
      setCaption("");
      const input = document.getElementById("agent-gallery-file") as HTMLInputElement | null;
      if (input) input.value = "";
      await load();
      onMessage("Foto adicionada à galeria da Jatobá.");
    } catch (caught) {
      onError(caught);
    } finally {
      setUploading(false);
    }
  };

  const remove = async (photo: GalleryPhoto) => {
    if (!window.confirm(`Excluir a foto “${photo.titulo}”?`)) return;
    try {
      await api(`/crm/agente/galeria/${encodeURIComponent(photo.id)}`, { method: "DELETE" });
      await load();
      onMessage("Foto removida da galeria.");
    } catch (caught) {
      onError(caught);
    }
  };

  const toggleDefault = async (photo: GalleryPhoto) => {
    const active = !photo.ativo;
    try {
      await api(`/crm/agente/galeria/padroes/${encodeURIComponent(photo.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ ativo: active }),
      });
      await load();
      onMessage(active ? "Foto padrão restaurada para o agente." : "Foto padrão ocultada do agente.");
    } catch (caught) {
      onError(caught);
    }
  };

  return <section className="agent-gallery-layout">
    <article className="agent-card agent-gallery-form">
      <div className="agent-card__title"><span><FaImage /></span><div><h2>Adicionar foto</h2><p>Estas imagens são permanentes e separadas do histórico temporário das conversas.</p></div></div>
      <form onSubmit={upload}>
        <label>Categoria<select value={category} onChange={(event) => setCategory(event.target.value as GalleryCategory)}>{Object.entries(galleryCategoryLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>Título<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={120} placeholder="Ex.: Mesa do brunch" /></label>
        <label>Legenda opcional<textarea value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={500} placeholder="Legenda curta enviada junto da imagem" /></label>
        <label className="agent-gallery-file">Imagem<input id="agent-gallery-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setFile(event.target.files?.[0] ?? null)} /><span>{file ? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB` : "JPG, PNG ou WebP · até 5 MB"}</span></label>
        <button className="agent-primary" type="submit" disabled={uploading || !file || !title.trim()}><FaImage />{uploading ? "Enviando…" : "Adicionar à galeria"}</button>
      </form>
    </article>
    <article className="agent-card agent-gallery-list-card">
      <div className="agent-card__title"><span><FaImage /></span><div><h2>Fotos disponíveis</h2><p>A Jatobá escolhe até três imagens da categoria solicitada.</p></div></div>
      {loading ? <p className="agent-empty">Carregando galeria…</p> : photos.length === 0 ? <p className="agent-empty">Nenhuma foto cadastrada. Adicione as primeiras imagens para habilitar o envio pelo bot.</p> : <div className="agent-gallery-grid">{photos.map((photo) => <article key={photo.id} className={!photo.ativo ? "is-inactive" : ""}>
        {photo.previewUrl ? <img src={photo.previewUrl} alt={photo.titulo} /> : <div className="agent-gallery-placeholder"><FaImage /></div>}
        <div><small>{galleryCategoryLabels[photo.categoria] || photo.categoria}</small><strong>{photo.titulo}</strong>{photo.legenda ? <p>{photo.legenda}</p> : null}<span>{photo.padrao ? photo.ativo ? "Foto padrão do site · ativa" : "Foto padrão do site · oculta" : `${(photo.sizeBytes / 1024 / 1024).toFixed(1)} MB`}</span></div>
        {photo.padrao
          ? <button type="button" className="agent-gallery-visibility" onClick={() => void toggleDefault(photo)} title={photo.ativo ? "Ocultar foto do agente" : "Restaurar foto para o agente"}>{photo.ativo ? <FaEyeSlash /> : <FaEye />}</button>
          : <button type="button" onClick={() => void remove(photo)} title="Excluir foto"><FaTrash /></button>}
      </article>)}</div>}
    </article>
  </section>;
}

function WhatsappPanel({ status, onReload, onMessage, onError }: { status: AgentStatus; onReload: () => Promise<void>; onMessage: (text: string) => void; onError: (error: unknown) => void }) {
  const [qr, setQr] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [progress, setProgress] = useState("");
  const [connectionState, setConnectionState] = useState("");
  const [retryAfter, setRetryAfter] = useState<number | null>(null);
  const [diagnostic, setDiagnostic] = useState("");
  const [phone, setPhone] = useState(() => formatPhone("5562991150376"));
  const [text, setText] = useState("Teste do Agente Vagafogo. Se você recebeu esta mensagem, a conexão está funcionando.");
  const [sending, setSending] = useState(false);
  const latest = useRef({ status, onReload, onMessage, onError });
  latest.current = { status, onReload, onMessage, onError };
  const mounted = useRef(true);
  const version = useRef(0);
  const operation = useRef<'connect' | 'logout' | null>(null);
  const controller = useRef<AbortController | null>(null);
  const testController = useRef<AbortController | null>(null);
  const requested = useRef(false);
  const alive = (id: number) => mounted.current && version.current === id;
  const errorText = (value: unknown): string => {
    if (typeof value === 'string') return value;
    if (!value || typeof value !== 'object') return '';
    const detail = value as { message?: unknown; code?: unknown; statusCode?: unknown };
    const code = detail.statusCode ?? detail.code;
    return typeof detail.message === 'string' ? `${detail.message}${code != null ? ` (${String(code)})` : ''}` : typeof code === 'number' || typeof code === 'string' ? String(code) : '';
  };
  const friendlyError = (value: string) => /\b405\b/.test(value)
    ? 'O WhatsApp recusou a conexão (405). Aguarde a próxima tentativa do gateway e consulte novamente.'
    : value;
  const pause = (milliseconds: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Consulta cancelada', 'AbortError')); return; }
    const abort = () => { window.clearTimeout(timer); signal.removeEventListener('abort', abort); reject(new DOMException('Consulta cancelada', 'AbortError')); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
  });

  const abortRequests = useCallback(() => {
    version.current++; requested.current = false; operation.current = null; controller.current?.abort(); testController.current?.abort();
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; abortRequests(); };
  }, [abortRequests]);

  useEffect(() => {
    if (!(status.ready || status.connected) || !requested.current) return;
    requested.current = false;
    const id = ++version.current;
    controller.current?.abort(); controller.current = null; operation.current = null;
    setConnecting(false); setQr(''); setDiagnostic(''); setRetryAfter(null); setConnectionState('connected');
    setProgress('WhatsApp reconectado com sucesso.');
    void latest.current.onReload().then(() => {
      if (mounted.current && version.current === id) latest.current.onMessage('WhatsApp reconectado com sucesso.');
    }).catch((caught) => { if (mounted.current && version.current === id) latest.current.onError(caught); });
  }, [status.ready, status.connected]);

  const finishConnected = async (id: number) => {
    if (!alive(id)) return;
    requested.current = false;
    setQr(''); setDiagnostic(''); setRetryAfter(null); setConnectionState('connected');
    setProgress('WhatsApp reconectado com sucesso.');
    await latest.current.onReload();
    if (alive(id)) latest.current.onMessage('WhatsApp reconectado com sucesso.');
  };

  const connect = async () => {
    if (operation.current) return;
    const id = ++version.current;
    const request = new AbortController();
    controller.current = request; operation.current = 'connect'; requested.current = true;
    setConnecting(true); setQr(''); setDiagnostic(''); setConnectionState('connecting'); setRetryAfter(null); setProgress('Consultando a conexão do WhatsApp…');
    try {
      for (let attempt = 0; attempt < 20; attempt += 1) {
        if (!alive(id)) return;
        if (latest.current.status.ready || latest.current.status.connected) { await finishConnected(id); return; }
        let data: { qrCode?: string; ready?: boolean; connected?: boolean; state?: string; lastError?: unknown; retryAfterMs?: number; message?: string };
        try {
          data = await api('/crm/agente/qrcode', { signal: request.signal }) as typeof data;
        } catch (caught) {
          if (!alive(id) || request.signal.aborted) return;
          if (attempt > 0) throw caught;
          setProgress('Não foi possível consultar o gateway. Tentando novamente…');
          await pause(2_000, request.signal);
          continue;
        }
        if (!alive(id)) return;
        if (data.ready === true || data.connected === true) { await finishConnected(id); return; }
        if (data.qrCode) { setQr(data.qrCode); setProgress(''); setRetryAfter(null); setDiagnostic(''); return; }
        const delay = typeof data.retryAfterMs === 'number' && Number.isFinite(data.retryAfterMs) && data.retryAfterMs > 0
          ? Math.max(500, Math.min(60_000, data.retryAfterMs)) : 2_000;
        setProgress(typeof data.message === 'string' && data.message.trim() ? data.message : 'Aguardando o gateway preparar a conexão.');
        setConnectionState(typeof data.state === 'string' ? data.state : 'pending');
        setDiagnostic(errorText(data.lastError)); setRetryAfter(delay);
        await latest.current.onReload();
        if (!alive(id)) return;
        if (latest.current.status.ready || latest.current.status.connected) { await finishConnected(id); return; }
        await pause(delay, request.signal);
      }
      if (alive(id)) { setRetryAfter(null); setProgress('A conexão ainda está em preparação. Aguarde o gateway e consulte o QR Code novamente.'); }
    } catch (caught) {
      if (alive(id) && !request.signal.aborted) { setDiagnostic(errorText(caught)); setRetryAfter(null); latest.current.onError(new Error(friendlyError(errorText(caught)) || 'Não foi possível consultar o gateway. Tente novamente.')); }
    } finally {
      if (alive(id)) { controller.current = null; operation.current = null; setConnecting(false); }
    }
  };
  const cancel = () => {
    if (operation.current !== 'connect') return;
    version.current++; requested.current = false; controller.current?.abort(); controller.current = null; operation.current = null;
    setConnecting(false); setRetryAfter(null); setProgress('Consulta interrompida.');
  };
  const disconnect = async () => {
    if (operation.current === 'logout') return;
    const id = ++version.current;
    controller.current?.abort(); requested.current = false;
    const request = new AbortController();
    controller.current = request; operation.current = 'logout';
    testController.current?.abort(); testController.current = null;
    setSending(false); setConnecting(false); setDisconnecting(true); setQr(''); setProgress(''); setRetryAfter(null); setDiagnostic('');
    try {
      await api('/crm/agente/logout', { method: 'POST', signal: request.signal });
      if (!alive(id)) return;
      await latest.current.onReload();
      if (alive(id)) latest.current.onMessage('WhatsApp desconectado.');
    } catch (caught) { if (alive(id) && !request.signal.aborted) latest.current.onError(caught); }
    finally { if (alive(id)) { controller.current = null; operation.current = null; setDisconnecting(false); } }
  };

  const canSend = Boolean(status.ready && status.contactControls?.ready !== false);
  const sendTest = async () => {
    if (testController.current || operation.current === 'logout' || !latest.current.status.ready || latest.current.status.contactControls?.ready === false || !phone || !text.trim()) return;
    const request = new AbortController(); testController.current = request; setSending(true);
    const active = () => mounted.current && testController.current === request && !request.signal.aborted;
    try {
      await api('/crm/agente/teste-whatsapp', { method: 'POST', body: JSON.stringify({ phone, text }), signal: request.signal });
      if (active()) latest.current.onMessage('Mensagem de teste enviada.');
    } catch (caught) { if (active()) latest.current.onError(caught); }
    finally { if (active()) { testController.current = null; setSending(false); } }
  };
  const failure = diagnostic || (!status.ready ? status.lastError || '' : '') || status.contactControls?.lastError || '';
  return <div className="agent-two-columns">
    <article className="agent-card agent-whatsapp-card"><div className="agent-card__title"><span><FaWhatsapp /></span><div><h2>Número do agente</h2><p>Use apenas este gateway para o número conectado.</p></div></div><div className={`agent-connection-state ${status.ready ? "is-online" : ""}`}><i /><div><strong>{status.ready ? "Conectado e pronto" : "Desconectado"}</strong><span>{status.connectedNumber ? formatPhone(status.connectedNumber) : status.lastState || "Aguardando conexão"}</span></div></div>
      {!status.ready ? <button className="agent-primary" onClick={() => void connect()} disabled={connecting || disconnecting}><FaPlug />{connecting ? "Aguardando conexão…" : "Conectar por QR Code"}</button> : <button className="agent-danger-outline" onClick={() => void disconnect()} disabled={disconnecting}><FaUnlink />{disconnecting ? 'Desconectando…' : 'Desconectar'}</button>}
      {connecting && <button type="button" className="agent-link" onClick={cancel}>Cancelar consulta</button>}
      {progress && <div className="agent-qr" role="status" aria-live="polite"><strong>{progress}</strong>{connecting && retryAfter ? <span>Nova consulta em {Math.ceil(retryAfter / 1000)}s.</span> : null}</div>}
      {qr ? <div className="agent-qr"><img src={qr} alt="QR Code do WhatsApp" /><strong>Escaneie em Aparelhos conectados</strong><span>WhatsApp → Menu → Aparelhos conectados → Conectar aparelho</span></div> : null}
      {failure ? <p className="agent-inline-error">{friendlyError(failure)}</p> : null}
      {connectionState || diagnostic ? <details style={{ marginTop: 12, fontSize: 12, lineHeight: 1.6 }}><summary>Diagnóstico da conexão</summary>{connectionState && <p>Estado: {connectionState}</p>}{diagnostic && <p>Última falha: {diagnostic}</p>}</details> : null}
    </article>
    <article className="agent-card agent-test-card"><div className="agent-card__title"><span><FaPaperPlane /></span><div><h2>Disparo de teste</h2><p>Valide uma mensagem isolada antes de ativar os fluxos.</p></div></div><label>Telefone com DDI<input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(formatPhone(event.target.value))} placeholder="+55 (62) 99999-9999" /></label><label>Mensagem<textarea value={text} onChange={(event) => setText(event.target.value)} /></label><button className="agent-primary" disabled={sending || disconnecting || !canSend || !phone || !text.trim()} onClick={() => void sendTest()}><FaPaperPlane />{sending ? "Enviando…" : "Enviar teste"}</button><small>Contatos bloqueados não recebem nem mesmo disparos de teste.</small></article>
  </div>;
}

function PromptPanel({ onMessage, onError }: { onMessage: (text: string) => void; onError: (error: unknown) => void }) {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<Array<{ role: "user" | "assistant"; text: string; media?: { type?: string; dataUrl?: string; items?: Array<{ dataUrl?: string; titulo?: string }> } }>>([]);
  const [sessionId, setSessionId] = useState("");
  const [testing, setTesting] = useState(false);
  useEffect(() => { api("/crm/agente/prompt").then((data) => setPrompt(String((data as { prompt?: string }).prompt || ""))).catch(onError).finally(() => setLoading(false)); }, [onError]);
  const test = async () => { const pergunta = input.trim(); if (!pergunta) return; setHistory((items) => [...items, { role: "user", text: pergunta }]); setInput(""); setTesting(true); try { const data = await api("/crm/agente/testar", { method: "POST", body: JSON.stringify({ pergunta, session_id: sessionId }) }) as { resposta?: string; session_id?: string; media?: { type?: string; dataUrl?: string; items?: Array<{ dataUrl?: string; titulo?: string }> } }; if (data.session_id) setSessionId(data.session_id); setHistory((items) => [...items, { role: "assistant", text: String(data.resposta || "Resposta vazia"), media: data.media }]); } catch (caught) { onError(caught); } finally { setTesting(false); } };
  return <div className="agent-prompt-grid"><article className="agent-card agent-prompt-editor"><div className="agent-card__title"><span><FaEdit /></span><div><h2>Prompt principal</h2><p>Não inclua regras de preço ou disponibilidade que pertencem ao sistema.</p></div></div>{loading ? <p>Carregando…</p> : <textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} />}<button className="agent-primary" disabled={saving || !prompt.trim()} onClick={async () => { setSaving(true); try { await api("/crm/agente/prompt", { method: "POST", body: JSON.stringify({ prompt }) }); onMessage("Prompt salvo. As novas regras entram na próxima resposta sem apagar as sessões ativas."); } catch (caught) { onError(caught); } finally { setSaving(false); } }}><FaSave />{saving ? "Salvando…" : "Salvar prompt"}</button></article><article className="agent-card agent-chat-test"><div className="agent-card__title"><span><FaComments /></span><div><h2>Teste privado</h2><p>Não envia WhatsApp nem cria cobrança. Leads usam o número padrão +55 (00) 00000-0000 e recebem o sinalizador TESTE.</p></div></div><div className="agent-test-history">{history.length === 0 ? <p>Envie uma pergunta para validar o comportamento.</p> : history.map((item, index) => <div key={`${item.role}-${index}`} className={item.role}>{item.media?.type === "gallery" ? <span className="agent-test-gallery">{item.media.items?.map((photo, photoIndex) => photo.dataUrl ? <img key={`${photo.titulo || "foto"}-${photoIndex}`} src={photo.dataUrl} alt={photo.titulo || "Foto da galeria"} /> : null)}</span> : item.media?.type === "image" && item.media.dataUrl ? <img className="agent-test-image" src={item.media.dataUrl} alt="Imagem gerada pelo fluxo" /> : null}<span>{item.text}</span></div>)}</div><div className="agent-test-input"><input value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void test(); }} placeholder="Pergunte como se fosse um cliente…" /><button onClick={() => void test()} disabled={testing || !input.trim()}><FaPaperPlane /></button></div><button className="agent-link" onClick={() => { setHistory([]); setSessionId(""); }}>Iniciar novo teste</button></article></div>;
}

function DiagnosticsPanel({ onError }: { onError: (error: unknown) => void }) {
  const [diagnostic, setDiagnostic] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const diagnosticData = await api("/crm/agente/diagnostico") as Record<string, unknown>;
      setDiagnostic(diagnosticData);
    } catch (caught) {
      onError(caught);
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { void load(); }, [load]);

  const config = diagnostic?.configuracao && typeof diagnostic.configuracao === "object" ? diagnostic.configuracao as Record<string, unknown> : {};
  const gateway = diagnostic?.gateway && typeof diagnostic.gateway === "object" ? diagnostic.gateway as Record<string, unknown> : {};
  const ai = diagnostic?.ai && typeof diagnostic.ai === "object" ? diagnostic.ai as Record<string, unknown> : {};
  const reservations = diagnostic?.reservas && typeof diagnostic.reservas === "object" ? diagnostic.reservas as Record<string, unknown> : {};
  const integrity = diagnostic?.integridade && typeof diagnostic.integridade === "object" ? diagnostic.integridade as Record<string, unknown> : {};
  const integritySummary = integrity.resumo && typeof integrity.resumo === "object" ? integrity.resumo as Record<string, unknown> : {};
  const integrityItems = Array.isArray(integrity.itens) ? integrity.itens.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : [];
  const checks = [
    { label: "Gateway do WhatsApp", ok: gateway.ok === true },
    { label: "Backend da IA", ok: ai.ok === true },
    { label: "Banco de reservas", ok: reservations.ok === true },
    { label: "Token entre serviços", ok: config.tokenInterno === true },
    { label: "Asaas no Vagafogo", ok: config.asaas === true },
  ];
  return <div className="agent-reservation-tests">
    <article className="agent-card agent-diagnostic-card"><div className="agent-card__title"><span><FaPlug /></span><div><h2>Diagnóstico dos serviços</h2><p>Confirma a ponte entre os dois Railways sem expor credenciais.</p></div></div>{loading ? <p className="agent-empty">Verificando integrações…</p> : <div className="agent-diagnostic-list">{checks.map((check) => <div className={check.ok ? "is-ok" : "is-failed"} key={check.label}><span>{check.ok ? <FaCheckCircle /> : <FaTimes />}</span><strong>{check.label}</strong><em>{check.ok ? "Pronto" : "Pendente"}</em></div>)}</div>}<button className="agent-primary" type="button" onClick={() => void load()} disabled={loading}><FaSyncAlt /> Atualizar diagnóstico</button></article>
    <article className="agent-card agent-integrity-card">
      <div className="agent-card__title"><span><FaShieldAlt /></span><div><h2>Integridade operacional</h2><p>Compara leads, pagamentos, reservas e confirmações dos últimos 30 dias.</p></div></div>
      {loading ? <p className="agent-empty">Analisando consistência…</p> : integrity.erro ? <p className="agent-inline-error">Não foi possível analisar: {String(integrity.erro)}</p> : <>
        <div className={`agent-integrity-state ${integrity.ok === true ? "is-ok" : "has-issues"}`}>
          <span>{integrity.ok === true ? <FaCheckCircle /> : <FaTimes />}</span>
          <div><strong>{integrity.ok === true ? "Nenhuma inconsistência encontrada" : `${Number(integritySummary.total ?? integrityItems.length)} item(ns) exigem revisão`}</strong><small>{Number(integritySummary.criticas ?? 0)} crítico(s) · {Number(integritySummary.atencao ?? 0)} atenção</small></div>
        </div>
        {integrityItems.length > 0 ? <div className="agent-integrity-list">{integrityItems.map((item, index) => <div className={item.severidade === "critica" ? "is-critical" : "is-warning"} key={String(item.id ?? index)}><span>{item.severidade === "critica" ? "Crítico" : "Atenção"}</span><strong>{String(item.titulo ?? "Inconsistência")}</strong><p>{String(item.descricao ?? "")}</p>{item.detectadoEm ? <small>{dateTimeLabel(String(item.detectadoEm))}</small> : null}</div>)}</div> : null}
      </>}
    </article>
  </div>;
}

function SettingsPanel({ onMessage, onError }: { onMessage: (text: string) => void; onError: (error: unknown) => void }) {
  const [config, setConfig] = useState<AgentConfig>({
    typingEnabled: true,
    replyDelayMs: 12000,
    typingMsPerChar: 45,
    typingMinMs: 1500,
    typingMaxMs: 9000,
    followupStartTime: "07:45",
    followupEndTime: "18:00",
    followupTimezone: "America/Sao_Paulo",
    humanHandoffAutoReturnMinutes: 20,
    inactivityEnabled: true,
    inactivityFirstMinutes: 30,
    inactivitySecondMinutes: 75,
    inactivitySuspendMinutes: 120,
    inactivityFirstMessage: "Oi! 🌿 Passando só para saber se você ainda gostaria de continuar. Quando puder, é só me responder — as informações que você já enviou continuam salvas, e retomamos de onde paramos.",
    inactivitySecondMessage: "Oi! 🌿 Passando só para saber se você ainda gostaria de continuar. Quando puder, é só me responder — as informações que você já enviou continuam salvas, e retomamos de onde paramos.",
    inactivitySuspendMessage: "O atendimento será suspenso internamente, sem enviar outra mensagem ao cliente.",
    audioNoticeEnabled: true,
    audioNoticeCooldownMinutes: 10,
    audioNoticeText: "Para manter seus dados de reserva corretos, este atendimento automático recebe as informações por texto. Por favor, escreva sua dúvida ou continue pela página oficial:\n\nhttps://vagafogo.com.br/reservar",
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  useEffect(() => { api("/crm/agente/config").then((data) => setConfig((current) => ({ ...current, ...(data as Partial<AgentConfig>) }))).catch(onError).finally(() => setLoading(false)); }, [onError]);
  const field = (label: string, key: keyof AgentConfig, divisor = 1, min = 0, step = divisor === 1000 ? .5 : 5) => <label>{label}<input type="number" min={min} step={step} value={Number(config[key]) / divisor} onChange={(event) => setConfig((current) => ({ ...current, [key]: Math.round(Number(event.target.value) * divisor) }))} /></label>;
  const textarea = (label: string, key: keyof AgentConfig, maxLength: number) => <label className="agent-settings-message">{label}<textarea maxLength={maxLength} value={String(config[key])} onChange={(event) => setConfig((current) => ({ ...current, [key]: event.target.value }))} /><small>{String(config[key]).length}/{maxLength} caracteres</small></label>;
  const configuredMinSeconds = Math.round((config.replyDelayMs + (config.typingEnabled ? config.typingMinMs : 0)) / 1000);
  const configuredMaxSeconds = Math.round((config.replyDelayMs + (config.typingEnabled ? config.typingMaxMs : 0)) / 1000);
  const validationError = config.typingMinMs > config.typingMaxMs
    ? "A digitação mínima não pode ser maior que a máxima."
    : config.humanHandoffAutoReturnMinutes < 1
      ? "O retorno do atendimento humano deve ocorrer após pelo menos 1 minuto."
      : config.inactivityEnabled && config.inactivitySuspendMinutes < config.inactivitySecondMinutes + 5
        ? "A suspensão deve ocorrer pelo menos 5 minutos depois da retomada."
        : config.inactivityEnabled && !config.inactivitySecondMessage.trim()
          ? "Preencha a mensagem única de retomada."
          : config.audioNoticeEnabled && !config.audioNoticeText.trim()
            ? "Preencha a orientação enviada para áudios."
            : "";
  return <article className="agent-card agent-settings">
    <div className="agent-card__title"><span><FaCog /></span><div><h2>Comportamento do agente</h2><p>Controle o ritmo das respostas, as retomadas automáticas e a orientação para áudios.</p></div></div>
    {loading ? <p>Carregando…</p> : <>
      <section className="agent-settings-section">
        <div className="agent-settings-section__head"><span><FaComments /></span><div><h3>Tempo de resposta</h3><p>O agrupamento começa novamente sempre que o cliente envia outra mensagem.</p></div></div>
        <div className="agent-response-estimate"><strong>{configuredMinSeconds}–{configuredMaxSeconds} segundos configurados</strong><span>mais o tempo necessário para a IA consultar e montar a resposta.</span></div>
        <label className="agent-toggle"><input type="checkbox" checked={config.typingEnabled} onChange={(event) => setConfig((current) => ({ ...current, typingEnabled: event.target.checked }))} /><span /><div><strong>Simular “digitando…”</strong><small>Mostra presença antes da resposta e evita um envio instantâneo artificial.</small></div></label>
        <div className="agent-settings-grid">{field("Tempo para agrupar mensagens (s)", "replyDelayMs", 1000, 1, .5)}{field("Digitação mínima (s)", "typingMinMs", 1000, 0, .5)}{field("Digitação máxima (s)", "typingMaxMs", 1000, 0, .5)}{field("Velocidade (ms por caractere)", "typingMsPerChar", 1, 0, 5)}</div>
      </section>

      <section className="agent-settings-section">
        <div className="agent-settings-section__head"><span><FaHeadset /></span><div><h3>Atendimento humano</h3><p>Evita que um contato fique pausado indefinidamente depois de ser encaminhado para a equipe.</p></div></div>
        <div className="agent-settings-grid">{field("Devolver ao bot após inatividade (min)", "humanHandoffAutoReturnMinutes", 1, 1, 1)}</div>
        <p className="agent-settings-note">Cada nova mensagem do cliente ou do atendente reinicia esse prazo. O retorno é silencioso e preserva o contexto da conversa.</p>
      </section>

      <section className="agent-settings-section">
        <div className="agent-settings-section__head"><span><FaComments /></span><div><h3>Retomada por inatividade</h3><p>Faça uma única tentativa educada e depois suspenda o atendimento sem apagar o contexto.</p></div></div>
        <label className="agent-toggle"><input type="checkbox" checked={config.inactivityEnabled} onChange={(event) => setConfig((current) => ({ ...current, inactivityEnabled: event.target.checked }))} /><span /><div><strong>Ativar retomadas automáticas</strong><small>Não envia retomadas quando o cliente disser que vai decidir e voltar depois.</small></div></label>
        {config.inactivityEnabled ? <>
          <div className="agent-settings-grid">{field("Enviar a retomada após (min)", "inactivitySecondMinutes", 1, 10, 5)}{field("Suspender internamente após (min)", "inactivitySuspendMinutes", 1, 15, 5)}</div>
          {textarea("Mensagem única de retomada", "inactivitySecondMessage", 1000)}
          <p className="agent-settings-note">Depois dessa tentativa, o acompanhamento é suspenso apenas no sistema. Nenhuma segunda mensagem é enviada ao cliente, e o contexto fica preservado caso ele volte.</p>
        </> : null}
      </section>

      <section className="agent-settings-section">
        <div className="agent-settings-section__head"><span><FaWhatsapp /></span><div><h3>Mensagens de áudio</h3><p>Defina se o agente orienta o cliente a enviar as informações da reserva por texto.</p></div></div>
        <label className="agent-toggle"><input type="checkbox" checked={config.audioNoticeEnabled} onChange={(event) => setConfig((current) => ({ ...current, audioNoticeEnabled: event.target.checked }))} /><span /><div><strong>Responder automaticamente a áudios</strong><small>O áudio continua sem ser armazenado ou transcrito.</small></div></label>
        {config.audioNoticeEnabled ? <><div className="agent-settings-grid">{field("Intervalo mínimo entre avisos (min)", "audioNoticeCooldownMinutes", 1, 1, 1)}</div>{textarea("Orientação enviada ao receber áudio", "audioNoticeText", 2000)}</> : null}
      </section>

      <section className="agent-settings-section">
        <div className="agent-settings-section__head"><span><FaComments /></span><div><h3>Janela de retomadas</h3><p>Lembretes ficam retidos fora deste período e saem somente na próxima janela permitida.</p></div></div>
        <div className="agent-settings-grid">
          <label>Início permitido<input type="time" value={config.followupStartTime} onChange={(event) => setConfig((current) => ({ ...current, followupStartTime: event.target.value }))} /></label>
          <label>Fim permitido<input type="time" value={config.followupEndTime} onChange={(event) => setConfig((current) => ({ ...current, followupEndTime: event.target.value }))} /></label>
          <label>Fuso horário<select value={config.followupTimezone} onChange={(event) => setConfig((current) => ({ ...current, followupTimezone: event.target.value }))}><option value="America/Sao_Paulo">Brasília — America/Sao_Paulo</option></select></label>
        </div>
      </section>
      {validationError ? <p className="agent-inline-error agent-settings-error">{validationError}</p> : null}
      <div className="agent-settings-save">
        <small>As alterações passam a valer no gateway em até 60 segundos.</small>
        <button className="agent-primary" disabled={saving || Boolean(validationError) || !config.followupStartTime || !config.followupEndTime} onClick={async () => { setSaving(true); try { await api("/crm/agente/config", { method: "POST", body: JSON.stringify(config) }); onMessage("Configuração salva. O gateway aplicará os novos valores em até 60 segundos."); } catch (caught) { onError(caught); } finally { setSaving(false); } }}><FaSave />{saving ? "Salvando…" : "Salvar comportamento"}</button>
      </div>
    </>}
  </article>;
}
