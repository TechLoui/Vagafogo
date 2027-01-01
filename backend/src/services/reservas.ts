import { db } from "./firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { removerDadosCartao } from "./sensitiveData";
import { v4 as uuidv4 } from "uuid";
import { PerguntaPersonalizadaResposta } from "../types/perguntasPersonalizadas";
import { reservaEstaConfirmada } from "./reservaStatus";
import { obterCamposRetencaoReservaNaCriacao } from "./reservaRetention";
import { mapaIdadesInteiras } from "./reservaIdades";
import type { CommercialAttribution } from "./affiliates";
import { normalizarDataNascimento } from "./customerBirthday";

const normalizarNumero = (valor: unknown) => {
  const numero = Number(valor);
  return Number.isFinite(numero) ? Math.max(numero, 0) : 0;
};

const somarMapa = (mapa?: Record<string, number>) => {
  if (!mapa) return 0;
  return Object.values(mapa).reduce((total, valor) => total + normalizarNumero(valor), 0);
};

const normalizarMapa = (mapa?: Record<string, number>) => {
  if (!mapa) return undefined;
  return Object.fromEntries(
    Object.entries(mapa).map(([chave, valor]) => [chave, normalizarNumero(valor)])
  );
};

export type AtribuicaoReservaPayload = Partial<Record<
  | "sessionId"
  | "entryDomain"
  | "entryPath"
  | "referringDomain"
  | "sourceDomain"
  | "sourceChannel"
  | "capturedAt"
  | "utmSource"
  | "utmMedium"
  | "utmCampaign"
  | "utmContent"
  | "utmTerm"
  | "gclid"
  | "fbclid"
  | "campaignId"
  | "recipientId"
  | "agentSessionId",
  unknown
>>;

const normalizarAtribuicao = (atribuicao?: AtribuicaoReservaPayload) => {
  if (!atribuicao || typeof atribuicao !== "object") return undefined;
  const limites: Record<keyof AtribuicaoReservaPayload, number> = {
    sessionId: 100,
    entryDomain: 180,
    entryPath: 300,
    referringDomain: 180,
    sourceDomain: 180,
    sourceChannel: 30,
    capturedAt: 40,
    utmSource: 180,
    utmMedium: 180,
    utmCampaign: 180,
    utmContent: 180,
    utmTerm: 180,
    gclid: 250,
    fbclid: 250,
    campaignId: 100,
    recipientId: 100,
    agentSessionId: 100,
  };
  const normalizada = Object.entries(limites).reduce<Record<string, string>>(
    (resultado, [campo, limite]) => {
      const valor = atribuicao[campo as keyof AtribuicaoReservaPayload];
      if (typeof valor === "string" && valor.trim()) {
        const normalizado = valor.trim().slice(0, limite);
        resultado[campo] = ["entryDomain", "referringDomain", "sourceDomain"].includes(campo)
          ? normalizado.toLowerCase().replace(/^https?:\/\//, "").split("/")[0].replace(/^www\./, "").replace(/:\d+$/, "")
          : normalizado;
      }
      return resultado;
    },
    {}
  );
  return Object.keys(normalizada).length > 0 ? normalizada : undefined;
};

export type GrupoParticipacaoPayload = {
  tipo: "combo" | "pacote";
  refId: string;
  nome: string;
  pacoteIds: string[];
  participantesPorTipo: Record<string, number>;
  participantes: number;
  idadesPorTipo?: Record<string, number[]>;
};

export const normalizarGruposParticipacao = (grupos?: GrupoParticipacaoPayload[]) => {
  if (!Array.isArray(grupos)) return [];
  return grupos
    .filter((grupo) => grupo && typeof grupo === "object")
    .map((grupo) => {
      const refId = grupo.refId?.toString().trim();
      const participantesPorTipo = normalizarMapa(grupo.participantesPorTipo) ?? {};
      const participantes = Math.max(
        somarMapa(participantesPorTipo),
        normalizarNumero(grupo.participantes)
      );
      const pacoteIds = Array.isArray(grupo.pacoteIds)
        ? grupo.pacoteIds
            .map((id) => id?.toString().trim())
            .filter((id): id is string => Boolean(id))
        : [];
      const idadesPorTipo = mapaIdadesInteiras(grupo.idadesPorTipo);
      return {
        tipo: grupo.tipo === "combo" ? "combo" : "pacote",
        refId,
        nome: grupo.nome?.toString().trim() || (grupo.tipo === "combo" ? "Combo" : "Pacote"),
        pacoteIds,
        participantesPorTipo,
        participantes,
        ...(Object.keys(idadesPorTipo).length > 0 ? { idadesPorTipo } : {}),
      };
    })
    .filter(
      (grupo): grupo is GrupoParticipacaoPayload =>
        Boolean(grupo.refId) && grupo.pacoteIds.length > 0 && grupo.participantes > 0
    );
};

const normalizarHorariosPorPacote = (horarios?: Record<string, string>) => {
  if (!horarios || typeof horarios !== "object") return {};
  return Object.fromEntries(
    Object.entries(horarios)
      .map(([pacoteId, horario]) => [pacoteId.toString().trim(), (horario ?? "").toString().trim()])
      .filter(([pacoteId, horario]) => Boolean(pacoteId) && Boolean(horario))
  );
};

export type CriarReservaPayload = {
  reservaId?: string;
  nome: string;
  dataNascimento?: string;
  cpf: string;
  email: string;
  valor: number;
  telefone: string;
  atividade: string;
  data: string;
  adultos: number;
  bariatrica: number;
  criancas: number;
  naoPagante: number;
  participantes: number;
  participantesPorTipo?: Record<string, number>;
  idadesPorTipo?: Record<string, number[]>;
  gruposParticipacao?: GrupoParticipacaoPayload[];
  pacoteIds?: string[];
  comboId?: string | null;
  horario: string | null;
  horariosPorPacote?: Record<string, string>;
  status?: string;
  observacao?: string;
  temPet?: boolean;
  confirmouCarteirinhaBariatrica?: boolean;
  perguntasPersonalizadas?: PerguntaPersonalizadaResposta[];
  atribuicao?: AtribuicaoReservaPayload;
  whatsappMarketingOptIn?: boolean;
  commercialAttribution?: CommercialAttribution;
};

export async function criarReserva(payload: CriarReservaPayload): Promise<string> {
  const {
    reservaId: reservaIdInformado,
    nome,
    dataNascimento,
    cpf,
    email,
    valor,
    telefone,
    atividade,
    data,
    adultos,
    bariatrica,
    criancas,
    naoPagante,
    participantes,
    participantesPorTipo,
    idadesPorTipo,
    gruposParticipacao,
    pacoteIds,
    comboId,
    horario,
    horariosPorPacote,
    status = "aguardando",
    observacao = "",
    temPet,
    confirmouCarteirinhaBariatrica,
    perguntasPersonalizadas,
    atribuicao,
    whatsappMarketingOptIn,
    commercialAttribution,
  } = payload;

  const participantesPorTipoNormalizado = normalizarMapa(participantesPorTipo);
  const idadesPorTipoNormalizado = mapaIdadesInteiras(idadesPorTipo);
  const gruposParticipacaoNormalizados = normalizarGruposParticipacao(gruposParticipacao);
  const participantesGrupos = gruposParticipacaoNormalizados.reduce(
    (total, grupo) => total + grupo.participantes,
    0
  );
  const mapaAtivo =
    participantesPorTipoNormalizado &&
    Object.keys(participantesPorTipoNormalizado).length > 0;
  const participantesCalculadosBase = mapaAtivo
    ? somarMapa(participantesPorTipoNormalizado)
    : (adultos ?? 0) + (bariatrica ?? 0) + (criancas ?? 0);
  const participantesCalculados = participantesCalculadosBase + (mapaAtivo ? 0 : (naoPagante ?? 0));
  const participantesConsiderados = Math.max(
    participantesGrupos,
    participantesCalculados,
    Number.isFinite(participantes) ? participantes : 0
  );
  const pacoteIdsNormalizados = Array.isArray(pacoteIds)
    ? pacoteIds
        .map((id) => id?.toString())
        .filter((id): id is string => Boolean(id))
    : [];
  const comboIdNormalizado = comboId ? comboId.toString() : null;
  const horariosPorPacoteNormalizado = normalizarHorariosPorPacote(horariosPorPacote);
  const atribuicaoNormalizada = normalizarAtribuicao(atribuicao);
  const dominioOrigem = atribuicaoNormalizada?.sourceDomain ?? atribuicaoNormalizada?.entryDomain;
  const canalOrigem = atribuicaoNormalizada?.sourceChannel === "whatsapp" ? "whatsapp" : "site";

  const reservaId = reservaIdInformado?.trim() || uuidv4();
  const reservaRef = doc(db, "reservas", reservaId);
  if (reservaIdInformado && (await getDoc(reservaRef)).exists()) {
    return reservaId;
  }
  const camposRetencao = obterCamposRetencaoReservaNaCriacao({ status });

  await setDoc(reservaRef, removerDadosCartao({
    nome,
    ...(normalizarDataNascimento(dataNascimento) ? { dataNascimento: normalizarDataNascimento(dataNascimento) } : {}),
    cpf,
    email,
    valor,
    telefone,
    atividade,
    data,
    participantes: participantesConsiderados,
    adultos,
    bariatrica,
    criancas,
    naoPagante,
    ...(mapaAtivo ? { participantesPorTipo: participantesPorTipoNormalizado } : {}),
    ...(Object.keys(idadesPorTipoNormalizado).length > 0
      ? { idadesPorTipo: idadesPorTipoNormalizado }
      : {}),
    ...(gruposParticipacaoNormalizados.length > 0
      ? { gruposParticipacao: gruposParticipacaoNormalizados }
      : {}),
    ...(pacoteIdsNormalizados.length > 0 ? { pacoteIds: pacoteIdsNormalizados } : {}),
    ...(comboIdNormalizado ? { comboId: comboIdNormalizado } : {}),
    horario,
    ...(Object.keys(horariosPorPacoteNormalizado).length > 0
      ? { horariosPorPacote: horariosPorPacoteNormalizado }
      : {}),
    status,
    origem: "checkout",
    canalOrigem,
    ...(dominioOrigem ? { dominioOrigem } : {}),
    ...(atribuicaoNormalizada ? { atribuicao: atribuicaoNormalizada } : {}),
    ...(commercialAttribution ? { commercialAttribution } : {}),
    ...(whatsappMarketingOptIn === true
      ? {
          whatsappMarketingOptIn: true,
          dataWhatsappMarketingOptIn: new Date(),
          origemWhatsappMarketingOptIn: "checkout",
        }
      : {}),
    confirmada: reservaEstaConfirmada({ status }),
    observacao,
    temPet,
    confirmouCarteirinhaBariatrica: confirmouCarteirinhaBariatrica === true,
    perguntasPersonalizadas: perguntasPersonalizadas ?? [],
    ...camposRetencao,
  }) as Record<string, unknown>);

  return reservaId;
}
